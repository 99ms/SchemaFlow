"""Plan supported PostgreSQL DDL operations without connecting to a database."""

from .compare import align, changes, properties
from .ddl import (
    add_constraint,
    column_sql,
    columns_sql,
    comment,
    create_index,
    create_table,
    data_type,
    qualify,
    quote,
    table_name,
)
from .expressions import check_names, expression
from .schema import INTEGERS, Column, Schema, type_name
from .validation import blocking

LOW = "Low risk"
REVIEW = "Requires review"
DESTRUCTIVE = "Potentially destructive"
BLOCKED = "Blocked or unsupported"


def plan(before: Schema, after: Schema) -> dict:
    operations = []

    def op(sql, affected, risk=LOW, review="", preflight=""):
        operations.append(
            {
                "number": len(operations) + 1,
                "sql": sql,
                "object": affected,
                "risk": risk,
                "review": review,
                "preflight": preflight,
                "depends_on": [len(operations)] if operations else [],
            }
        )

    for schema in (before, after):
        for issue in blocking(schema):
            op("", issue.description, BLOCKED, issue.resolution)
    if operations:
        return {"operations": operations, "sql": None}

    old = {table.id: table for table in before.tables}
    new = {table.id: table for table in after.tables}
    shared = sorted(old.keys() & new.keys(), key=lambda i: table_name(old[i]))
    removed_ns = sorted(set(before.namespaces) - set(after.namespaces))
    added_ns = sorted(set(after.namespaces) - set(before.namespaces))
    changed_types = {}
    removed_cols = {}
    for tid in shared:
        left = {col.id: col for col in old[tid].columns}
        right = {col.id: col for col in new[tid].columns}
        changed_types[tid] = {cid for cid in left.keys() & right.keys() if data_type(left[cid]) != data_type(right[cid])}
        removed_cols[tid] = left.keys() - right.keys()
        for cid in sorted(left.keys() & right.keys()):
            if left[cid].identity != right[cid].identity:
                op(
                    "",
                    f"{table_name(new[tid])}.{right[cid].name}",
                    BLOCKED,
                    "Plan identity sequence changes and ownership manually.",
                )

    def choose(old_obj, new_obj):
        updated = {item.id: item for item in new_obj}
        return {item.id for item in old_obj if properties(item) != properties(updated.get(item.id))}

    remove_keys, remove_indexes, add_keys, add_indexes = {}, {}, {}, {}
    for tid, source in old.items():
        target = new.get(tid)
        affected = changed_types.get(tid, set()) | removed_cols.get(tid, set())
        remove_keys[tid] = choose(source.constraints, target.constraints if target else [])
        remove_indexes[tid] = choose(source.indexes, target.indexes if target else [])
        remove_keys[tid].update(
            k.id
            for k in source.constraints
            if k.kind != "foreign"
            and (
                set(k.columns) & affected
                or (
                    k.kind == "check"
                    and source.id in new
                    and {col.name for col in source.columns if col.id in affected} & check_names(k.expression or "")
                )
            )
        )
        remove_indexes[tid].update(i.id for i in source.indexes if any(k.column in affected for k in i.columns))
    for tid, source in old.items():
        for key in source.constraints:
            if key.kind != "foreign":
                continue
            target_id = key.target or ""
            target = old[target_id]
            cols = set(key.target_columns)
            target_key_changes = any(
                item.id in remove_keys[target_id] and cols == set(item.columns)
                for item in target.constraints
                if item.kind in {"primary", "unique"}
            ) or any(
                item.id in remove_indexes[target_id] and cols == {k.column for k in item.columns}
                for item in target.indexes
                if item.unique
            )
            if (
                target_id not in new
                or target_key_changes
                or cols & changed_types.get(target_id, set())
                or set(key.columns) & changed_types.get(tid, set())
            ):
                remove_keys[tid].add(key.id)

    for tid, target in new.items():
        source = old.get(tid)
        add_keys[tid] = choose(target.constraints, source.constraints if source else []) | remove_keys.get(tid, set())
        add_indexes[tid] = choose(target.indexes, source.indexes if source else []) | remove_indexes.get(tid, set())

    # A transaction handles cycles by dropping referencing constraints first.
    for foreign in (True, False):
        for tid, table in sorted(old.items(), key=lambda pair: table_name(pair[1])):
            for key in sorted(table.constraints, key=lambda k: k.name):
                if (key.kind == "foreign") != foreign or key.id not in remove_keys[tid]:
                    continue
                if tid not in new and not foreign:
                    continue
                op(
                    f"ALTER TABLE {table_name(table)} DROP CONSTRAINT {quote(key.name)};",
                    key.name,
                    REVIEW,
                    "Review dependencies and the integrity rule being removed.",
                )
    for tid in shared:
        table = old[tid]
        for idx in sorted(table.indexes, key=lambda i: i.name):
            if idx.id in remove_indexes[tid]:
                op(
                    f"DROP INDEX {qualify(table.namespace, idx.name)};",
                    idx.name,
                    REVIEW,
                    "Review query plans and any uniqueness guarantee.",
                )
    for tid in sorted(old.keys() - new.keys(), key=lambda i: table_name(old[i])):
        name = table_name(old[tid])
        op(f"DROP TABLE {name};", name, DESTRUCTIVE, "Back up the table. Dropped records cannot be recovered by reverse DDL.")
    for ns in added_ns:
        op(f"CREATE SCHEMA {quote(ns)};", ns)

    occupied = {(t.namespace, t.name): t.id for t in old.values() if t.id in new}
    occupied.update(
        {
            (t.namespace, item.name): item.id
            for t in old.values()
            if t.id in new
            for item in (*t.indexes, *t.constraints)
            if item.id not in remove_indexes[t.id] | remove_keys[t.id]
            and (not hasattr(item, "kind") or item.kind in {"primary", "unique"})
        }
    )
    for tid in shared:
        left, right = old[tid], new[tid]
        current = left.model_copy()
        if left.namespace != right.namespace:
            target_names = [left.name] + [
                item.name for item in (*left.indexes, *left.constraints) if occupied.get((left.namespace, item.name)) == item.id
            ]
            if any((right.namespace, name) in occupied for name in target_names):
                op(
                    "",
                    table_name(right),
                    BLOCKED,
                    "Move through a temporary name or namespace to avoid a relation-name collision.",
                )
            else:
                op(
                    f"ALTER TABLE {table_name(current)} SET SCHEMA {quote(right.namespace)};",
                    table_name(right),
                    REVIEW,
                    "Review external queries and privileges for the new namespace.",
                )
                for name in target_names:
                    occupied[right.namespace, name] = occupied.pop((current.namespace, name))
                current.namespace = right.namespace
        if left.name != right.name:
            if (current.namespace, right.name) in occupied:
                op("", table_name(right), BLOCKED, "Use an intermediate unique name to avoid a relation-name collision.")
            else:
                op(
                    f"ALTER TABLE {table_name(current)} RENAME TO {quote(right.name)};",
                    table_name(right),
                    REVIEW,
                    "Update application queries that use the old name.",
                )
                occupied[current.namespace, right.name] = occupied.pop((current.namespace, current.name))

    for tid in sorted(new.keys() - old.keys(), key=lambda i: table_name(new[i])):
        op(create_table(new[tid]), table_name(new[tid]))
    for tid in shared:
        left, table = old[tid], new[tid]
        name = table_name(table)
        previous = {col.id: col for col in left.columns}
        current = {col.id: col for col in table.columns}
        occupied_cols = {col.name for col in left.columns if col.id in current}
        for cid in sorted(previous.keys() - current.keys(), key=lambda i: previous[i].name):
            col = previous[cid]
            op(
                f"ALTER TABLE {name} DROP COLUMN {quote(col.name)};",
                f"{name}.{col.name}",
                DESTRUCTIVE,
                "Back up the existing values. Reverse DDL cannot recover them.",
            )
        touched: list[tuple[Column, Column]] = []
        for cid in sorted(previous.keys() & current.keys(), key=lambda i: current[i].name):
            a, b = previous[cid], current[cid]
            if a.name != b.name:
                if b.name in occupied_cols:
                    op("", f"{name}.{b.name}", BLOCKED, "Use a temporary column name to avoid a rename collision.")
                else:
                    occupied_cols.remove(a.name)
                    occupied_cols.add(b.name)
                    op(
                        f"ALTER TABLE {name} RENAME COLUMN {quote(a.name)} TO {quote(b.name)};",
                        f"{name}.{b.name}",
                        REVIEW,
                        "Update queries that still use the old column name.",
                    )
            touched.append((a, b))
        for a, b in touched:
            location = f"{name}.{b.name}"
            prefix = f"ALTER TABLE {name} ALTER COLUMN {quote(b.name)}"
            type_changed = data_type(a) != data_type(b)
            if type_changed:
                old_kind, new_kind = type_name(a.type), type_name(b.type)
                text = {"CHAR", "VARCHAR", "TEXT"}
                family = INTEGERS | {"NUMERIC", "REAL", "DOUBLE PRECISION"}
                if not (old_kind == new_kind or {old_kind, new_kind} <= family or {old_kind, new_kind} <= text):
                    op("", location, BLOCKED, "Specify and verify a data conversion with an explicit USING expression.")
                else:
                    if a.default is not None:
                        op(f"{prefix} DROP DEFAULT;", location, REVIEW, "The default is recreated after the type change.")
                    op(
                        f"{prefix} TYPE {data_type(b)};",
                        location,
                        DESTRUCTIVE,
                        "Verify conversion, precision, lengths and range against representative data. This may rewrite and lock the table.",
                    )
            if (
                (a.default is None) != (b.default is None)
                or (a.default is not None and b.default is not None and expression(a.default) != expression(b.default))
                or (type_changed and b.default is not None)
            ):
                if b.default is not None:
                    op(
                        f"{prefix} SET DEFAULT {expression(b.default)};",
                        location,
                        REVIEW,
                        "Verify the new default for future inserts.",
                    )
                elif not type_changed:
                    op(f"{prefix} DROP DEFAULT;", location)
            if a.nullable != b.nullable:
                target = "DROP" if b.nullable else "SET"
                source_table, source_col = table_name(left), quote(a.name)
                op(
                    f"{prefix} {target} NOT NULL;",
                    location,
                    LOW if b.nullable else REVIEW,
                    "" if b.nullable else "Backfill existing NULLs before adding NOT NULL.",
                    "" if b.nullable else f"SELECT count(*) FROM {source_table} WHERE {source_col} IS NULL;",
                )
            if a.description != b.description:
                op(comment(table, b), location)
        for cid in sorted(current.keys() - previous.keys(), key=lambda i: current[i].name):
            col = current[cid]
            if not col.nullable and col.default is None and col.identity is None:
                op(
                    "",
                    f"{name}.{col.name}",
                    BLOCKED,
                    "Add the column as nullable, backfill existing rows, and then apply NOT NULL. Empty tables may add it directly.",
                    f"SELECT count(*) FROM {table_name(left)};",
                )
                continue
            op(
                f"ALTER TABLE {name} ADD COLUMN {column_sql(col)};",
                f"{name}.{col.name}",
                LOW if col.nullable and col.default is None else REVIEW,
                "" if col.nullable and col.default is None else "Check the backfill behavior, existing rows and lock duration.",
            )

    for tid, table in sorted(new.items(), key=lambda pair: table_name(pair[1])):
        name = table_name(table)
        for key in sorted(table.constraints, key=lambda k: k.name):
            if key.kind == "foreign" or key.id not in add_keys[tid]:
                continue
            preflight = ""
            if tid in old and key.kind in {"primary", "unique"}:
                previous = {column.id for column in old[tid].columns}
                if set(key.columns) <= previous:
                    names = columns_sql(old[tid], key.columns)
                    preflight = f"SELECT {names}, count(*) FROM {table_name(old[tid])} GROUP BY {names} HAVING count(*) > 1;"
            op(
                add_constraint(table, key, new),
                key.name,
                REVIEW if tid in old else LOW,
                "Verify existing rows satisfy the new constraint." if tid in old else "",
                preflight,
            )
        for idx in sorted(table.indexes, key=lambda i: i.name):
            if idx.id in add_indexes[tid]:
                op(
                    create_index(table, idx),
                    idx.name,
                    REVIEW if tid in old else LOW,
                    "Verify lock duration and uniqueness against existing rows." if tid in old else "",
                )
        if table.description != (old[tid].description if tid in old else ""):
            op(comment(table), name)
        old_ids = {col.id for col in old[tid].columns} if tid in old else set()
        for col in table.columns:
            if col.id not in old_ids and col.description:
                op(comment(table, col), f"{name}.{col.name}")
    for tid, table in sorted(new.items(), key=lambda pair: table_name(pair[1])):
        for key in sorted(table.constraints, key=lambda k: k.name):
            if key.kind == "foreign" and key.id in add_keys[tid]:
                preflight = ""
                if tid in old and key.target in old:
                    local, remote = old[tid], old[key.target]
                    local_names = {col.id: quote(col.name) for col in local.columns}
                    remote_names = {col.id: quote(col.name) for col in remote.columns}
                    if set(key.columns) <= local_names.keys() and set(key.target_columns) <= remote_names.keys():
                        pairs = zip(key.columns, key.target_columns, strict=True)
                        matched = " AND ".join(f"p.{remote_names[b]} = c.{local_names[a]}" for a, b in pairs)
                        nonnull = " AND ".join(f"c.{local_names[a]} IS NOT NULL" for a in key.columns)
                        preflight = (
                            f"SELECT count(*) FROM {table_name(local)} c WHERE {nonnull} AND NOT EXISTS "
                            f"(SELECT 1 FROM {table_name(remote)} p WHERE {matched});"
                        )
                op(
                    add_constraint(table, key, new),
                    key.name,
                    REVIEW,
                    "Check existing references and the effect of ON DELETE and ON UPDATE actions.",
                    preflight,
                )
    for ns in removed_ns:
        if ns == "public":
            op("", ns, BLOCKED, "Review removal of the default public namespace manually.")
        else:
            op(f"DROP SCHEMA {quote(ns)};", ns, REVIEW, "Verify the namespace is empty. The script does not use CASCADE.")
    executable = not any(entry["risk"] == BLOCKED for entry in operations)
    sql = None
    if executable:
        sql = "\n".join(["BEGIN;", *(entry["sql"] for entry in operations), "COMMIT;", ""]) if operations else ""
    return {"operations": operations, "sql": sql}


def migration(before: Schema, after: Schema, mappings: dict[str, str] | None = None) -> dict:
    if before == after:
        after = after.model_copy(deep=True)
    else:
        after = align(before, after, mappings)
    forward = plan(before, after)
    reverse = plan(after, before) if forward["sql"] is not None else {"sql": None, "operations": []}
    return {
        "forward": forward,
        "reverse": reverse,
        "changes": changes(before, after),
        "rollback": "Reverse DDL restores supported structure only. Deleted values and lossy conversions require a verified backup. Restoring a required column may also need a manual backfill.",
        "checklist": [
            "Review operations and application dependencies.",
            "Review and run applicable preflight queries against the original schema.",
            "Verify backups and rehearse on representative data before deployment.",
        ],
    }
