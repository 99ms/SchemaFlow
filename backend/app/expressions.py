import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError

# SQLGlot's AST is checked by node type before it can be emitted into DDL.
_ALLOWED = (
    exp.Literal,
    exp.Null,
    exp.Boolean,
    exp.Column,
    exp.Identifier,
    exp.Paren,
    exp.Neg,
    exp.Not,
    exp.And,
    exp.Or,
    exp.Add,
    exp.Sub,
    exp.Mul,
    exp.Div,
    exp.Mod,
    exp.EQ,
    exp.NEQ,
    exp.GT,
    exp.GTE,
    exp.LT,
    exp.LTE,
    exp.Is,
    exp.Between,
    exp.In,
    exp.Cast,
    exp.DataType,
    exp.DataTypeParam,
    exp.CurrentTimestamp,
    exp.CurrentDate,
    exp.CurrentTime,
    exp.Coalesce,
    exp.Lower,
    exp.Upper,
    exp.Length,
)


def parse_expression(value: str, *, check: bool = False) -> exp.Expression:
    if len(value) > 2000:
        raise ValueError("Expressions are limited to 2,000 characters")
    try:
        parsed = sqlglot.parse(value, read="postgres", max_errors=1)
    except (SqlglotError, RecursionError, ValueError) as error:
        raise ValueError("Expression could not be parsed") from error
    if len(parsed) != 1 or parsed[0] is None:
        raise ValueError("Enter exactly one expression")
    root = parsed[0]
    for index, node in enumerate(root.walk()):
        if index >= 160:
            raise ValueError("Expression exceeds the supported complexity limit")
        if (
            isinstance(node, exp.Anonymous)
            and not node.expressions
            and node.name.lower()
            in {
                "now",
                "gen_random_uuid",
            }
            and isinstance(node.this, str)
        ):
            continue
        if not isinstance(node, _ALLOWED) or node.comments:
            raise ValueError(f"Unsupported expression element: {node.key}")
        if isinstance(node, exp.Column) and (not check or node.table or node.db or node.catalog):
            raise ValueError("Only unqualified column references in CHECK are supported")
        if isinstance(node, exp.Identifier) and not isinstance(node.parent, exp.Column):
            raise ValueError("Unsupported identifier in expression")
        if isinstance(node, exp.Identifier) and not node.quoted:
            node.set("this", node.name.lower())
        if isinstance(node, exp.DataType) and node.this == exp.DataType.Type.USERDEFINED:
            raise ValueError("Custom casts require manual review")
    return root


def expression(value: str, *, check: bool = False) -> str:
    return parse_expression(value, check=check).sql(dialect="postgres", identify=True, comments=False)


def check_names(value: str) -> set[str]:
    return {column.name for column in parse_expression(value, check=True).find_all(exp.Column)}
