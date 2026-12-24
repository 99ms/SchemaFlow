"""Persistence operations for owned projects and their immutable snapshots."""

import json
from datetime import timezone
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .contracts import Backup, Metadata, Preferences, Working
from .db import Project, Version, utcnow
from .schema import Schema, uid
from .validation import validate


def require_project(db: Session, user_id: str, project_id: str) -> Project:
    project = db.scalar(select(Project).where(Project.id == project_id, Project.owner_id == user_id))
    if not project:
        raise HTTPException(404, "Project not found")
    return project


def require_version(db: Session, project: Project, version_id: str) -> Version:
    result = db.scalar(select(Version).where(Version.project_id == project.id, Version.id == version_id))
    if not result:
        raise HTTPException(404, "Version not found")
    return result


def version_rows(db: Session, project: Project):
    return db.scalars(select(Version).where(Version.project_id == project.id).order_by(Version.number.desc())).all()


def timestamp(value):
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def snapshot_data(row: Version, full=True):
    result = {
        "id": row.id,
        "number": row.number,
        "name": row.name,
        "description": row.description,
        "created_at": timestamp(row.created_at),
        "content_hash": row.content_hash,
    }
    if full:
        result.update(schema=row.schema, layout=row.layout)
    return result


def project_data(row: Project, full=True):
    result = {
        "id": row.id,
        "name": row.name,
        "description": row.description,
        "dialect": row.dialect,
        "revision": row.revision,
        "preferences": row.preferences,
        "created_at": timestamp(row.created_at),
        "updated_at": timestamp(row.updated_at),
    }
    if full:
        result.update(schema=row.schema, layout=row.layout)
    else:
        result["table_count"] = len(row.schema["tables"])
        result["version_count"] = row.next_version - 1
    return result


def normalized(working: Working, strict=False):
    schema = working.document
    ids = {table.id for table in schema.tables}
    layout = {key: point.model_dump() for key, point in working.layout.items() if key in ids}
    issues = validate(schema)
    integrity = {"duplicate-id", "missing-reference", "foreign-columns", "constraint-columns", "index-columns"}
    failures = [issue for issue in issues if issue.code in integrity or (strict and issue.severity == "error")]
    if failures:
        raise HTTPException(422, {"message": "Schema has invalid structure", "issues": [item.__dict__ for item in failures[:30]]})
    return schema.model_dump(), layout


def create(db: Session, owner: str, data: Metadata, working: Working | None = None) -> Project:
    schema, layout = normalized(working or Working(schema=Schema()))
    row = Project(
        id=uid(),
        owner_id=owner,
        name=data.name,
        description=data.description,
        preferences=data.preferences.model_dump(),
        schema=schema,
        layout=layout,
    )
    db.add(row)
    db.flush()
    return row


def write_revision(db: Session, row: Project, revision: int, **values):
    updated = db.execute(
        update(Project)
        .where(Project.id == row.id, Project.owner_id == row.owner_id, Project.revision == revision)
        .values(**values, revision=Project.revision + 1, updated_at=utcnow())
        .returning(Project.revision)
    ).scalar_one_or_none()
    if updated is None:
        db.rollback()
        raise HTTPException(
            409,
            {
                "code": "revision-conflict",
                "message": "The project was saved elsewhere. Reload the latest revision before editing.",
            },
        )
    return updated


def append_version(
    db: Session, project: Project, number: int, name: str, description: str, schema: dict, layout: dict, created_at=None
):
    digest = sha256(json.dumps(schema, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
    row = Version(
        id=uid(),
        project_id=project.id,
        number=number,
        name=name,
        description=description,
        content_hash=digest,
        schema=schema,
        layout=layout,
        created_at=created_at or utcnow(),
    )
    db.add(row)
    db.flush()
    return row


def backup(db: Session, project: Project):
    versions = version_rows(db, project)
    return {
        "backup_version": 1,
        "project": {"name": project.name, "description": project.description, "preferences": project.preferences},
        "schema": project.schema,
        "layout": project.layout,
        "versions": [
            {
                "name": row.name,
                "description": row.description,
                "schema": row.schema,
                "layout": row.layout,
                "created_at": timestamp(row.created_at),
            }
            for row in reversed(versions)
        ],
    }


def restore_backup(db: Session, owner: str, payload: Backup, name: str | None = None):
    normalized(payload)
    metadata = Metadata(
        name=name or payload.project.name,
        description=payload.project.description,
        preferences=Preferences.model_validate(payload.project.preferences),
    )
    row = create(db, owner, metadata, payload)
    for number, version in enumerate(payload.versions, start=1):
        schema, layout = normalized(version)
        append_version(db, row, number, version.name, version.description, schema, layout, version.created_at)
    row.next_version = len(payload.versions) + 1
    return row
