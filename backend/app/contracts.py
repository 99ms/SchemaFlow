import re
from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator

from .schema import Document, Id, Layout, Schema

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Note = Annotated[str, StringConstraints(max_length=4000)]


class Credentials(Document):
    email: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=254)]
    password: Annotated[str, StringConstraints(min_length=12, max_length=256)]

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter an email address")
        return value.lower()


class Confirmation(Document):
    password: Annotated[str, StringConstraints(min_length=12, max_length=256)]


class PasswordChange(Confirmation):
    new_password: Annotated[str, StringConstraints(min_length=12, max_length=256)]


class UserPreferences(Document):
    theme: Literal["dark", "light", "amoled"] = "dark"


class Preferences(Document):
    autosave: bool = True
    grid: bool = True
    snap: bool = False
    minimap: bool = True


class Metadata(Document):
    name: Label
    description: Note = ""
    preferences: Preferences = Field(default_factory=Preferences)


class Working(Document):
    document: Schema = Field(alias="schema")
    layout: Layout = Field(default_factory=dict)


class Save(Working):
    revision: int = Field(ge=1)


class Revision(Document):
    revision: int = Field(ge=1)


class Snapshot(Revision):
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ""
    description: Note = ""


class BackupVersion(Working):
    name: Annotated[str, StringConstraints(max_length=120)] = ""
    description: Note = ""
    created_at: datetime | None = None

    @field_validator("created_at")
    @classmethod
    def check_timezone(cls, value):
        if value and value.utcoffset() is None:
            raise ValueError("Snapshot timestamps must include a timezone")
        return value


class Backup(Working):
    backup_version: Literal[1]
    project: Metadata
    versions: list[BackupVersion] = Field(default_factory=list, max_length=100)


class Import(Document):
    sql: Annotated[str, StringConstraints(min_length=1, max_length=240000)]


class ApplyImport(Import):
    acknowledge: bool = False
    name: Label = "Imported schema"
    project_id: Id | None = None
    revision: int | None = Field(default=None, ge=1)


class CompareRequest(Document):
    before: Id
    after: Id
    mappings: Annotated[dict[Id, Id], Field(max_length=250)] = Field(default_factory=dict)
