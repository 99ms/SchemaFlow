"""Canonical schema format v1. Diagram coordinates are stored separately."""

from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator


def uid() -> str:
    return str(uuid4())


Id = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
Name = Annotated[str, StringConstraints(min_length=1, max_length=63, pattern=r"^[^\x00]+$")]
Description = Annotated[str, StringConstraints(max_length=4000)]
Expression = Annotated[str, StringConstraints(min_length=1, max_length=2000)]
Action = Literal["NO ACTION", "RESTRICT", "CASCADE", "SET NULL", "SET DEFAULT"]


class Document(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    @field_validator("*")
    @classmethod
    def reject_nul(cls, value):
        if isinstance(value, str) and "\0" in value:
            raise ValueError("NUL characters are unsupported")
        return value


class Column(Document):
    id: Id = Field(default_factory=uid)
    name: Name
    type: Annotated[str, StringConstraints(min_length=1, max_length=200)] = "INTEGER"
    parameters: list[int] = Field(default_factory=list, max_length=2)
    nullable: bool = True
    default: Expression | None = None
    identity: Literal["ALWAYS", "BY DEFAULT"] | None = None
    description: Description = ""


class Constraint(Document):
    id: Id = Field(default_factory=uid)
    name: Name
    kind: Literal["primary", "unique", "check", "foreign"]
    columns: list[Id] = Field(default_factory=list, max_length=32)
    expression: Expression | None = None
    target: Id | None = None
    target_columns: list[Id] = Field(default_factory=list, max_length=32)
    on_delete: Action = "NO ACTION"
    on_update: Action = "NO ACTION"


class IndexColumn(Document):
    column: Id
    order: Literal["ASC", "DESC"] = "ASC"


class Index(Document):
    id: Id = Field(default_factory=uid)
    name: Name
    columns: list[IndexColumn] = Field(min_length=1, max_length=32)
    unique: bool = False


class Table(Document):
    id: Id = Field(default_factory=uid)
    name: Name
    namespace: Name = "public"
    description: Description = ""
    columns: list[Column] = Field(default_factory=list, max_length=250)
    constraints: list[Constraint] = Field(default_factory=list, max_length=150)
    indexes: list[Index] = Field(default_factory=list, max_length=100)


class Schema(Document):
    format_version: Literal[1] = 1
    dialect: Literal["postgresql"] = "postgresql"
    namespaces: list[Name] = Field(default_factory=lambda: ["public"], max_length=100)
    tables: list[Table] = Field(default_factory=list, max_length=200)


class Position(Document):
    x: float = Field(ge=-1000000, le=1000000)
    y: float = Field(ge=-1000000, le=1000000)


Layout = Annotated[dict[Id, Position], Field(max_length=200)]


TYPES = (
    "SMALLINT",
    "INTEGER",
    "BIGINT",
    "NUMERIC",
    "REAL",
    "DOUBLE PRECISION",
    "VARCHAR",
    "CHAR",
    "TEXT",
    "DATE",
    "TIME",
    "TIMESTAMP",
    "TIMESTAMPTZ",
    "BOOLEAN",
    "UUID",
    "JSON",
    "JSONB",
    "BYTEA",
)
ALIASES = dict(
    zip(
        (
            "INT",
            "INT4",
            "INT2",
            "INT8",
            "DECIMAL",
            "FLOAT4",
            "FLOAT8",
            "CHARACTER VARYING",
            "CHARACTER",
            "BOOL",
            "TIMESTAMP WITH TIME ZONE",
            "TIMESTAMP WITHOUT TIME ZONE",
            "TIME WITHOUT TIME ZONE",
        ),
        (
            "INTEGER",
            "INTEGER",
            "SMALLINT",
            "BIGINT",
            "NUMERIC",
            "REAL",
            "DOUBLE PRECISION",
            "VARCHAR",
            "CHAR",
            "BOOLEAN",
            "TIMESTAMPTZ",
            "TIMESTAMP",
            "TIME",
        ),
        strict=True,
    )
)
INTEGERS = {"SMALLINT", "INTEGER", "BIGINT"}


def type_name(value: str) -> str:
    normalized = " ".join(value.upper().split())
    return ALIASES.get(normalized, normalized)
