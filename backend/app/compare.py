"""Match structural documents and produce deterministic, machine-readable changes."""

from .expressions import expression
from .schema import Schema, type_name


def align(before: Schema, after: Schema, mappings: dict[str, str] | None = None) -> Schema:
    """Maps old table/column IDs to newly imported IDs, with explicit matches first."""
    after = after.model_copy(deep=True)
    original = {table.id: table for table in before.tables}
    qualified = {(table.namespace, table.name): table.id for table in before.tables}
    mappings = mappings or {}
    reverse = {value: key for key, value in mappings.items()}
    if len(reverse) != len(mappings):
        raise ValueError("Rename mappings must be one-to-one")
    remap, columns = {}, {}
    used_tables, used_mappings = set(), set()
    after_ids = {table.id for table in after.tables}
    match_by_name = not (original.keys() & after_ids)
    for table in after.tables:
        incoming = table.id
        fallback = qualified.get((table.namespace, table.name))
        candidate = reverse.get(incoming) or (incoming if incoming in original else None)
        if match_by_name and candidate is None and fallback not in after_ids and fallback not in mappings:
            candidate = fallback
        match = original.get(candidate)
        if incoming in reverse and not match:
            raise ValueError("Table mapping must reference an existing source table")
        if not match:
            continue
        if match.id in used_tables:
            raise ValueError("Table matches overlap")
        used_tables.add(match.id)
        if incoming in reverse:
            used_mappings.add(incoming)
        remap[incoming] = match.id
        table.id = match.id
        old_columns = {col.id: col for col in match.columns}
        by_name = {col.name: col.id for col in match.columns}
        incoming_columns = {col.id for col in table.columns}
        used_columns = set()
        for col in table.columns:
            fallback_col = by_name.get(col.name)
            col_id = reverse.get(col.id) or (col.id if col.id in old_columns else None)
            if (
                (match_by_name or incoming != match.id)
                and col_id is None
                and fallback_col not in incoming_columns
                and fallback_col not in mappings
            ):
                col_id = fallback_col
            if col.id in reverse and col_id not in old_columns:
                raise ValueError("Column mapping must stay within a matched table")
            if col_id in old_columns:
                if col_id in used_columns:
                    raise ValueError("Column matches overlap")
                used_columns.add(col_id)
                if col.id in reverse:
                    used_mappings.add(col.id)
                columns[col.id] = col_id
                col.id = col_id
        for previous, current in ((match.constraints, table.constraints), (match.indexes, table.indexes)):
            ids = {item.id for item in previous}
            current_ids = {item.id for item in current}
            names = {item.name: item.id for item in previous}
            for item in current:
                fallback_id = names.get(item.name)
                if (
                    (match_by_name or incoming != match.id)
                    and item.id not in ids
                    and fallback_id
                    and fallback_id not in current_ids
                ):
                    item.id = fallback_id
    if used_mappings != reverse.keys():
        raise ValueError("Unknown rename mapping target")
    for table in after.tables:
        for key in table.constraints:
            key.columns = [columns.get(item, item) for item in key.columns]
            key.target = remap.get(key.target, key.target)
            key.target_columns = [columns.get(item, item) for item in key.target_columns]
        for index in table.indexes:
            for item in index.columns:
                item.column = columns.get(item.column, item.column)
    return after


def table_identity(table):
    return f"{table.namespace}.{table.name}"


def properties(item):
    if item is None:
        return None
    data = item.model_dump(exclude={"id"})
    if "type" in data:
        data["type"] = type_name(data["type"])
    if data.get("kind") == "check":
        data["columns"] = []
    for field in ("default", "expression"):
        if data.get(field):
            try:
                data[field] = expression(data[field], check=field == "expression")
            except ValueError:
                # Invalid drafts can still be compared as saved text.
                pass
    return data


def changes(before: Schema, after: Schema) -> list[dict]:
    result = []

    def add(kind, name, old, new, table, fields=None):
        change = "added" if old is None else "removed" if new is None else "modified"
        risk = (
            "Potentially destructive"
            if (change == "removed" and kind in {"table", "column", "namespace"})
            else "Requires review"
            if (
                kind == "constraint"
                or (kind == "column" and fields and set(fields) & {"nullable", "type", "parameters", "identity"})
            )
            else "Low risk"
        )
        if kind == "column" and (
            (new and old is None and not new["nullable"] and new["default"] is None and new["identity"] is None)
            or (fields and "identity" in fields)
        ):
            risk = "Blocked or unsupported"
        result.append(
            {
                "kind": kind,
                "name": name,
                "table": table,
                "change": change,
                "fields": fields or [],
                "before": old,
                "after": new,
                "risk": risk,
            }
        )

    for name in sorted(set(before.namespaces) ^ set(after.namespaces)):
        add("namespace", name, name if name in before.namespaces else None, name if name in after.namespaces else None, "")
    old_tables = {table.id: table for table in before.tables}
    new_tables = {table.id: table for table in after.tables}
    for table_id in sorted(
        old_tables.keys() | new_tables.keys(), key=lambda key: (table_identity(new_tables.get(key) or old_tables[key]), key)
    ):
        old, new = old_tables.get(table_id), new_tables.get(table_id)
        name = table_identity(new or old)
        if old is None or new is None:
            add("table", name, properties(old), properties(new), name)
            continue
        table_fields = [field for field in ("name", "namespace", "description") if getattr(old, field) != getattr(new, field)]
        if table_fields:
            add(
                "table",
                name,
                {field: getattr(old, field) for field in table_fields},
                {field: getattr(new, field) for field in table_fields},
                name,
                table_fields,
            )
        for kind, attr in (("column", "columns"), ("constraint", "constraints"), ("index", "indexes")):
            previous = {item.id: item for item in getattr(old, attr)}
            current = {item.id: item for item in getattr(new, attr)}
            for key in sorted(previous.keys() | current.keys(), key=lambda key: ((current.get(key) or previous[key]).name, key)):
                left, right = properties(previous.get(key)), properties(current.get(key))
                if left != right:
                    fields = [field for field in left if left[field] != right[field]] if left and right else None
                    add(kind, (current.get(key) or previous[key]).name, left, right, name, fields)
    return result


def compare(before: Schema, after: Schema, mappings: dict[str, str] | None = None) -> dict:
    aligned = align(before, after, mappings)
    result = changes(before, aligned)
    old_tables = {table.id for table in before.tables}
    new_tables = {table.id for table in aligned.tables}
    removed = [table for table in before.tables if table.id not in new_tables]
    added = [table for table in aligned.tables if table.id not in old_tables]
    ambiguous = []
    if removed and added:
        ambiguous.append({"kind": "table", "before": [item.id for item in removed], "after": [item.id for item in added]})
    old = {t.id: t for t in before.tables}
    for table in aligned.tables:
        if table.id not in old:
            continue
        old_ids = {col.id for col in old[table.id].columns}
        new_ids = {col.id for col in table.columns}
        if old_ids - new_ids and new_ids - old_ids:
            ambiguous.append(
                {
                    "kind": "column",
                    "table": table_identity(table),
                    "before": sorted(old_ids - new_ids),
                    "after": sorted(new_ids - old_ids),
                }
            )
    affected = {row["table"] for row in result if row["table"]}
    affected_ids = {table.id for table in aligned.tables if table_identity(table) in affected}
    affected.update(table_identity(table) for table in before.tables if table.id in affected_ids)
    relationships = {}
    for schema in (before, aligned):
        tables = {table.id: table for table in schema.tables}
        for table in schema.tables:
            for key in table.constraints:
                target = tables.get(key.target)
                if key.kind == "foreign" and target and ({table_identity(table), table_identity(target)} & affected):
                    relationships[key.id] = {
                        "id": key.id,
                        "name": key.name,
                        "source": table_identity(table),
                        "target": table_identity(target),
                    }
    return {
        "changes": result,
        "ambiguous": ambiguous,
        "relationships": sorted(relationships.values(), key=lambda item: (item["source"], item["name"])),
        "summary": {kind: sum(row["change"] == kind for row in result) for kind in ("added", "removed", "modified")},
    }
