"""Bounded PostgreSQL DDL importer. Expressions are delegated to SQLGlot."""

import re
from dataclasses import dataclass

from pydantic import ValidationError

from .expressions import expression
from .schema import TYPES, Column, Constraint, Index, IndexColumn, Schema, Table, type_name
from .validation import health

# Keep strings, quoted identifiers and dollar bodies atomic while splitting DDL.
LEX = re.compile(
    r"""(?P<comment>--[^\r\n]*|/\*.*?\*/)|(?P<dollar>\$(?:[A-Za-z_]\w*)?\$)"""
    r"""|(?P<atom>[Ee]'(?:''|\\.|[^'\\])*'|'(?:''|[^'])*'|"(?:[^"]|"")*")|(?P<symbol>[(),;])|(?P<other>.)""",
    re.S,
)
IDENT = r'(?:"(?:[^"]|"")+"|[A-Za-z_][\w$]*)'
QUAL = rf"{IDENT}(?:\s*\.\s*{IDENT})?"
FLAGS = re.I | re.S
COLUMN_CLAUSE = re.compile(
    r"(?:NOT\s+NULL|NULL|PRIMARY\s+KEY|UNIQUE|CHECK|REFERENCES|CONSTRAINT|DEFAULT|GENERATED)(?=\s|\(|$)",
    FLAGS,
)


class Unsupported(ValueError):
    pass


def split(text: str, delimiter: str) -> list[tuple[str, int]]:
    results = []
    position = depth = line = start_line = 0
    has_content = False
    parts: list[str] = []
    while position < len(text):
        match = LEX.match(text, position)
        assert match is not None
        token = match.group()
        end = match.end()
        if match.lastgroup == "dollar":
            closing = text.find(token, end)
            if closing < 0:
                raise ValueError("Unterminated dollar-quoted body")
            end = closing + len(token)
            token = text[position:end]
        if match.lastgroup == "comment":
            if token.startswith("/*") and "/*" in token[2:]:
                raise ValueError("Nested block comments are outside the import grammar")
            token = " " + "\n" * token.count("\n")
        if match.lastgroup == "other" and (token in {"'", '"'} or text[position : position + 2] == "/*"):
            raise ValueError("Unterminated quoted string, identifier or block comment")
        separated = False
        if match.lastgroup == "symbol":
            if token == "(":
                depth += 1
                if depth > 64:
                    raise ValueError("SQL nesting exceeds 64 levels")
            elif token == ")":
                depth -= 1
                if depth < 0:
                    raise ValueError("Unmatched closing parenthesis")
            elif token == delimiter and depth == 0:
                results.append(("".join(parts).strip(), start_line + 1))
                parts.clear()
                separated = True
                has_content = False
        if not separated:
            if not has_content and token.strip():
                start_line = line
                has_content = True
            if has_content:
                parts.append(token)
        line += token.count("\n")
        position = end
    if depth:
        raise ValueError("Unclosed parenthesis")
    results.append(("".join(parts).strip(), start_line + 1))
    return [(value, row) for value, row in results if value]


def identifier(raw: str) -> str:
    if not re.fullmatch(IDENT, raw.strip()):
        raise ValueError(f"Invalid SQL identifier: {raw[:80]}")
    value = raw.strip()
    return value[1:-1].replace('""', '"') if value.startswith('"') else value.lower()


def qualified(raw: str) -> tuple[str, str]:
    match = re.fullmatch(rf"({IDENT})(?:\s*\.\s*({IDENT}))?", raw.strip())
    if not match:
        raise ValueError("Expected a PostgreSQL relation name")
    if match[2] is None:
        return "public", identifier(match[1])
    return identifier(match[1]), identifier(match[2])


def groups(value: str) -> tuple[str, str]:
    if not value.startswith("("):
        raise ValueError("Expected a parenthesized list")
    depth = 0
    for match in LEX.finditer(value):
        if match.lastgroup != "symbol":
            continue
        if match.group() == "(":
            depth += 1
        if match.group() == ")":
            depth -= 1
            if depth == 0:
                return value[1 : match.start()], value[match.end() :].strip()
    raise ValueError("Unclosed parenthesized list")


def take_until_clause(text: str, *, allow_initial_null: bool = False) -> tuple[str, str]:
    depth = 0
    for token in LEX.finditer(text):
        raw, start = token.group(), token.start()
        if token.lastgroup == "symbol":
            depth += (raw == "(") - (raw == ")")
        if depth or token.lastgroup != "other":
            continue
        if start and not text[start - 1].isspace():
            continue
        if allow_initial_null and not start and re.match(r"NULL\b", text, FLAGS):
            continue
        if COLUMN_CLAUSE.match(text, start):
            return text[:start].strip(), text[start:].strip()
    return text.strip(), ""


def parse_type(raw: str) -> tuple[str, list[int]]:
    if len(raw) > 200:
        raise ValueError("Type definitions are limited to 200 characters")
    params = re.fullmatch(r"([\w ]+?)\s*\(\s*(-?\d+)(?:\s*,\s*(-?\d+))?\s*\)([\w ]*)", raw)
    normalized = type_name((params[1] + params[4]) if params else raw)
    if normalized not in TYPES:
        return raw, []
    return normalized, [int(value) for value in params.groups()[1:3] if value is not None] if params else []


def constraint_name(table: Table, base: str) -> str:
    occupied = {item.name for item in table.constraints}
    name = base.encode()[:57].decode(errors="ignore")
    candidate = name
    sequence = 2
    while candidate in occupied:
        candidate = f"{name}_{sequence}"
        sequence += 1
    return candidate


@dataclass
class Pending:
    table: Table
    constraint: Constraint
    target: tuple[str, str]
    columns: list[str]
    line: int


def add_key(table: Table, value: str, pending: list[Pending], line: int, inline: Column | None = None) -> str:
    explicit = re.match(rf"CONSTRAINT\s+({IDENT})\s+", value, FLAGS)
    name = identifier(explicit[1]) if explicit else None
    if explicit:
        value = value[explicit.end() :]
    kind_match = re.match(r"PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|REFERENCES", value, FLAGS)
    if not kind_match:
        raise Unsupported(f"Unsupported constraint: {value[:100]}")
    kind = " ".join(kind_match.group().upper().split())
    rest = value[kind_match.end() :].strip()
    lookup = {column.name: column for column in table.columns}

    def names(raw):
        return [identifier(part) for part, _ in split(raw, ",")]

    source = [inline] if inline else []
    if kind in {"PRIMARY KEY", "UNIQUE", "FOREIGN KEY"} and not inline:
        column_list, rest = groups(rest)
        try:
            source = [lookup[col] for col in names(column_list)]
        except KeyError as error:
            raise ValueError(f"Unknown constraint column {error.args[0]}") from error
    columns = [column.id for column in source]
    base = f"{table.name}_{'_'.join(column.name for column in source)}".rstrip("_")
    suffix = {"PRIMARY KEY": "pkey", "UNIQUE": "key", "CHECK": "check", "REFERENCES": "fkey", "FOREIGN KEY": "fkey"}[kind]
    kind_name = {
        "PRIMARY KEY": "primary",
        "UNIQUE": "unique",
        "CHECK": "check",
        "REFERENCES": "foreign",
        "FOREIGN KEY": "foreign",
    }[kind]
    key = Constraint(
        name=name or constraint_name(table, f"{table.name if kind_name == 'primary' else base}_{suffix}"),
        kind=kind_name,
        columns=columns,
    )
    if kind_name == "primary":
        for col in source:
            col.nullable = False
    elif kind_name == "check":
        raw, rest = groups(rest)
        key.expression = expression(raw, check=True)
    elif kind_name == "foreign":
        if kind == "FOREIGN KEY":
            match = re.match(r"REFERENCES\s+", rest, FLAGS)
            if not match:
                raise ValueError("Expected REFERENCES")
            rest = rest[match.end() :]
        target = re.match(QUAL, rest, FLAGS)
        if not target:
            raise ValueError("Expected referenced table")
        target_name = qualified(target.group())
        rest = rest[target.end() :].strip()
        remote = []
        if rest.startswith("("):
            raw, rest = groups(rest)
            remote = names(raw)
        actions = set()
        while action := re.match(
            r"ON\s+(DELETE|UPDATE)\s+(NO\s+ACTION|RESTRICT|CASCADE|SET\s+NULL|SET\s+DEFAULT)\b", rest, FLAGS
        ):
            event = action[1].lower()
            if event in actions:
                raise ValueError(f"Duplicate ON {event.upper()} action")
            actions.add(event)
            setattr(key, f"on_{event}", " ".join(action[2].upper().split()))
            rest = rest[action.end() :].strip()
        pending.append(Pending(table, key, target_name, remote, line))
    table.constraints.append(key)
    return rest


def add_column(table: Table, value: str, pending: list[Pending], line: int) -> None:
    token = re.match(rf"({IDENT})\s+(.+)$", value, FLAGS)
    if not token:
        raise ValueError("Expected column name and data type")
    raw_type, rest = take_until_clause(token[2])
    kind, params = parse_type(raw_type)
    col = Column(name=identifier(token[1]), type=kind, parameters=params)
    table.columns.append(col)
    if kind.upper() in {"SERIAL", "BIGSERIAL", "SMALLSERIAL"}:
        # Preserve serial declarations rather than pretending they were identity columns.
        col.nullable = False
    while rest:
        match = re.match(r"(NOT\s+NULL|NULL)\b", rest, FLAGS)
        identity = re.match(r"GENERATED\s+(ALWAYS|BY\s+DEFAULT)\s+AS\s+IDENTITY\b", rest, FLAGS)
        default = re.match(r"DEFAULT\s+", rest, FLAGS)
        if match:
            if " ".join(match[1].upper().split()) == "NULL" and (
                col.identity or any(key.kind == "primary" and col.id in key.columns for key in table.constraints)
            ):
                raise ValueError("NULL conflicts with an identity or primary key")
            col.nullable = match[1].upper() == "NULL"
            rest = rest[match.end() :].strip()
        elif identity:
            col.identity = " ".join(identity[1].upper().split())
            col.nullable = False
            rest = rest[identity.end() :].strip()
        elif default:
            raw, rest = take_until_clause(rest[default.end() :], allow_initial_null=True)
            col.default = expression(raw)
        else:
            rest = add_key(table, rest, pending, line, col)


def preview(sql: str) -> dict:
    error, unsupported = [], []
    schema = Schema()
    tables: dict[tuple[str, str], Table] = {}
    pending: list[Pending] = []
    deferred = []

    def diagnostic(collection, line, message, statement=""):
        collection.append({"line": line, "message": message, "statement": statement[:160]})

    try:
        statements = split(sql, ";")
        if len(statements) > 1000:
            raise ValueError("Import is limited to 1,000 statements")
    except ValueError as problem:
        statements = []
        diagnostic(error, 1, str(problem))
    for sql_text, line in statements:
        before_pending = len(pending)
        try:
            if len(sql_text) > 60000:
                raise ValueError("Individual statements are limited to 60,000 characters")
            namespace = re.fullmatch(rf"CREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?({IDENT})", sql_text, FLAGS)
            table_match = re.match(rf"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?({QUAL})\s*", sql_text, FLAGS)
            if namespace:
                name = identifier(namespace[1])
                if name not in schema.namespaces:
                    schema.namespaces.append(name)
            elif table_match:
                namespace_name, name = qualified(table_match[1])
                if (namespace_name, name) in tables:
                    raise ValueError("Duplicate CREATE TABLE")
                body, tail = groups(sql_text[table_match.end() :])
                if tail:
                    raise Unsupported(f"Unsupported CREATE TABLE suffix: {tail[:100]}")
                table = Table(name=name, namespace=namespace_name)
                parts = split(body, ",")
                for part, _ in parts:
                    if not re.match(r"CONSTRAINT\b|PRIMARY\s+KEY|UNIQUE\s*\(|CHECK\s*\(|FOREIGN\s+KEY", part, FLAGS):
                        add_column(table, part, pending, line)
                for part, _ in parts:
                    if re.match(r"CONSTRAINT\b|PRIMARY\s+KEY|UNIQUE\s*\(|CHECK\s*\(|FOREIGN\s+KEY", part, FLAGS):
                        remainder = add_key(table, part, pending, line)
                        if remainder:
                            raise Unsupported(f"Unsupported constraint suffix: {remainder[:100]}")
                tables[namespace_name, name] = table
                if namespace_name not in schema.namespaces:
                    schema.namespaces.append(namespace_name)
            else:
                deferred.append((sql_text, line))
        except (ValueError, ValidationError) as problem:
            del pending[before_pending:]
            diagnostic(unsupported if isinstance(problem, Unsupported) else error, line, str(problem), sql_text)

    for sql_text, line in deferred:
        before_pending = len(pending)
        table = None
        original = None
        try:
            alter = re.fullmatch(rf"ALTER\s+TABLE\s+(?:ONLY\s+)?({QUAL})\s+ADD\s+(.*)", sql_text, FLAGS)
            idx = re.fullmatch(
                rf"CREATE\s+(UNIQUE\s+)?INDEX\s+({IDENT})\s+ON\s+({QUAL})\s*(?:USING\s+btree\s*)?(\(.*)", sql_text, FLAGS
            )
            note = re.fullmatch(rf"COMMENT\s+ON\s+(TABLE|COLUMN)\s+({QUAL}(?:\s*\.\s*{IDENT})?)\s+IS\s+(.+)", sql_text, FLAGS)
            if alter:
                table = tables[qualified(alter[1])]
                original = table.model_copy(deep=True)
                payload = alter[2]
                if re.match(r"CONSTRAINT\b|PRIMARY\s+KEY|UNIQUE\s*\(|CHECK\s*\(|FOREIGN\s+KEY", payload, FLAGS):
                    remainder = add_key(table, payload, pending, line)
                    if remainder:
                        raise Unsupported(f"Unsupported ALTER constraint suffix: {remainder[:100]}")
                else:
                    add_column(table, re.sub(r"^COLUMN\s+", "", payload, flags=FLAGS), pending, line)
            elif idx:
                table = tables[qualified(idx[3])]
                original = table.model_copy(deep=True)
                body, rest = groups(idx[4])
                if rest:
                    raise Unsupported("Only simple, non-partial B-tree indexes are supported")
                lookup = {col.name: col.id for col in table.columns}
                keys = []
                for part, _ in split(body, ","):
                    entry = re.fullmatch(rf"({IDENT})(?:\s+(ASC|DESC))?", part, FLAGS)
                    if not entry:
                        raise Unsupported("Only named columns and ASC/DESC index ordering are supported")
                    keys.append(IndexColumn(column=lookup[identifier(entry[1])], order=(entry[2] or "ASC").upper()))
                table.indexes.append(Index(name=identifier(idx[2]), unique=bool(idx[1]), columns=keys))
            elif note:
                raw = note[3].strip()
                if raw.upper() == "NULL":
                    description = ""
                elif re.fullmatch(r"[Ee]'(?:''|\\.|[^'\\])*'", raw, re.S):
                    description = re.sub(
                        r"\\(.)",
                        lambda match: {"n": "\n", "r": "\r", "t": "\t"}.get(match[1], match[1]),
                        raw[2:-1].replace("''", "'"),
                    )
                elif re.fullmatch(r"'(?:''|[^'])*'", raw, re.S):
                    description = raw[1:-1].replace("''", "'")
                else:
                    raise Unsupported("COMMENT requires a string literal or NULL")
                parts = [identifier(match.group()) for match in re.finditer(IDENT, note[2])]
                column = parts.pop() if note[1].upper() == "COLUMN" else None
                table = tables[(parts[0], parts[1]) if len(parts) == 2 else ("public", parts[0])]
                if column is None:
                    table.description = description
                else:
                    next(item for item in table.columns if item.name == column).description = description
            else:
                raise Unsupported("Statement is outside the supported schema grammar")
        except (ValueError, KeyError, StopIteration) as problem:
            del pending[before_pending:]
            if table and original:
                table.columns, table.constraints, table.indexes = original.columns, original.constraints, original.indexes
                for ref in pending:
                    if ref.table is table:
                        ref.constraint = next(key for key in table.constraints if key.id == ref.constraint.id)
            diagnostic(
                unsupported if isinstance(problem, Unsupported) else error, line, str(problem) or "Unknown column", sql_text
            )
    for ref in pending:
        try:
            target = tables[ref.target]
            lookup = {col.name: col.id for col in target.columns}
            ref.constraint.target = target.id
            ref.constraint.target_columns = (
                [lookup[name] for name in ref.columns]
                if ref.columns
                else next(key.columns for key in target.constraints if key.kind == "primary")
            )
        except (KeyError, StopIteration):
            diagnostic(error, ref.line, f"Unresolved reference in {ref.constraint.name}")
    schema.tables = list(tables.values())
    try:
        schema = Schema.model_validate(schema.model_dump())
    except ValidationError as problem:
        diagnostic(error, 1, f"Schema limits or properties are invalid: {problem.errors(include_input=False)[0]['msg']}")
        schema = Schema()
    report = health(schema)
    return {"schema": schema.model_dump(), "errors": error, "unsupported": unsupported, "health": report}
