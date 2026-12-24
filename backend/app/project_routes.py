from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from . import projects
from .compare import compare
from .contracts import ApplyImport, Backup, CompareRequest, Import, Metadata, Revision, Save, Snapshot, Working
from .db import Project, Version, utcnow
from .demos import EXAMPLES, example
from .documentation import documentation
from .migration import migration
from .schema import Schema
from .security import authenticated_write, get_db, session_user
from .sql_import import preview
from .validation import health

router = APIRouter(prefix="/api", tags=["Projects and schemas"])


def read_project(project_id: str, auth=Depends(session_user), db: Session = Depends(get_db)):
    return projects.require_project(db, auth[1].id, project_id)


def edit_project(project_id: str, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    return projects.require_project(db, auth[1].id, project_id)


@router.get("/dashboard")
def dashboard(auth=Depends(session_user), db: Session = Depends(get_db)):
    owned = db.scalars(select(Project).where(Project.owner_id == auth[1].id).order_by(Project.updated_at.desc())).all()
    versions = db.execute(
        select(Version, Project.name)
        .join(Project)
        .where(Project.owner_id == auth[1].id)
        .order_by(Version.created_at.desc())
        .limit(5)
    ).all()
    return {
        "projects": len(owned),
        "tables": sum(len(row.schema["tables"]) for row in owned),
        "versions": sum(row.next_version - 1 for row in owned),
        "projects_with_errors": sum(bool(health(Schema.model_validate(row.schema))["errors"]) for row in owned),
        "recent": [projects.project_data(row, False) for row in owned[:6]],
        "recent_versions": [
            {**projects.snapshot_data(version, False), "project_id": version.project_id, "project_name": name}
            for version, name in versions
        ],
    }


@router.get("/projects")
def index(
    auth=Depends(session_user),
    db: Session = Depends(get_db),
    q: str = Query(default="", max_length=120),
    sort: Literal["updated", "name", "created"] = "updated",
):
    order = {"updated": Project.updated_at.desc(), "name": Project.name.asc(), "created": Project.created_at.desc()}
    statement = select(Project).where(Project.owner_id == auth[1].id)
    if q:
        statement = statement.where(
            Project.name.icontains(q, autoescape=True) | Project.description.icontains(q, autoescape=True)
        )
    return [projects.project_data(row, False) for row in db.scalars(statement.order_by(order[sort], Project.id))]


@router.post("/projects", status_code=201)
def create_project(payload: Metadata, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    row = projects.create(db, auth[1].id, payload)
    db.commit()
    return projects.project_data(row)


@router.post("/projects/backup", status_code=201)
def import_backup(payload: Backup, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    row = projects.restore_backup(db, auth[1].id, payload)
    db.commit()
    return projects.project_data(row)


@router.get("/examples")
def examples(auth=Depends(session_user)):
    return [
        {"id": key, "name": name, "description": desc, "tables": len(tables)} for key, (name, desc, tables) in EXAMPLES.items()
    ]


@router.post("/examples/{key}", status_code=201)
def copy_example(key: str, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    if key not in EXAMPLES:
        raise HTTPException(404, "Example not found")
    row = projects.restore_backup(db, auth[1].id, example(key))
    db.commit()
    return projects.project_data(row)


@router.post("/import/preview")
def preview_import(payload: Import, auth=Depends(authenticated_write)):
    return preview(payload.sql)


@router.post("/import/apply")
def apply_import(payload: ApplyImport, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    row = projects.require_project(db, auth[1].id, payload.project_id) if payload.project_id else None
    result = preview(payload.sql)
    if result["errors"] or result["health"]["errors"]:
        raise HTTPException(422, "Resolve SQL or schema errors before import")
    if (
        result["unsupported"] or any(issue["code"] == "unsupported-type" for issue in result["health"]["issues"])
    ) and not payload.acknowledge:
        raise HTTPException(422, "Acknowledge unsupported statements or types before importing")
    schema = Schema.model_validate(result["schema"])
    working = Working(schema=schema)
    if row:
        if payload.revision is None:
            raise HTTPException(422, "A revision is required to replace a working schema")
        data, layout = projects.normalized(working, strict=True)
        projects.write_revision(db, row, payload.revision, schema=data, layout=layout)
    else:
        row = projects.create(db, auth[1].id, Metadata(name=payload.name), working)
    db.commit()
    return projects.project_data(row)


@router.get("/projects/{project_id}")
@router.get("/projects/{project_id}/working")
def retrieve(row: Project = Depends(read_project)):
    return projects.project_data(row)


@router.put("/projects/{project_id}")
def update_project(payload: Metadata, row: Project = Depends(edit_project), db: Session = Depends(get_db)):
    row.name, row.description = payload.name, payload.description
    row.preferences = payload.preferences.model_dump()
    row.updated_at = utcnow()
    db.commit()
    return projects.project_data(row)


@router.put("/projects/{project_id}/working")
def save(payload: Save, row: Project = Depends(edit_project), db: Session = Depends(get_db)):
    schema, layout = projects.normalized(payload)
    revision = projects.write_revision(db, row, payload.revision, schema=schema, layout=layout)
    db.commit()
    return {"revision": revision}


@router.delete("/projects/{project_id}", status_code=204)
def remove(row: Project = Depends(edit_project), db: Session = Depends(get_db)):
    db.delete(row)
    db.commit()


@router.post("/projects/{project_id}/duplicate", status_code=201)
def duplicate(row: Project = Depends(edit_project), db: Session = Depends(get_db)):
    data = Backup.model_validate(projects.backup(db, row))
    name = f"{row.name[:113]} (copy)"
    copy = projects.restore_backup(db, row.owner_id, data, name)
    db.commit()
    return projects.project_data(copy)


@router.get("/projects/{project_id}/backup")
def export_backup(row: Project = Depends(read_project), db: Session = Depends(get_db)):
    return projects.backup(db, row)


@router.get("/projects/{project_id}/health")
def report(row: Project = Depends(read_project)):
    return health(Schema.model_validate(row.schema))


@router.post("/projects/{project_id}/health")
def draft_report(payload: Working, row: Project = Depends(edit_project)):
    return health(payload.document)


@router.get("/projects/{project_id}/documentation/{kind}")
def export(kind: Literal["sql", "markdown", "json", "mermaid"], row: Project = Depends(read_project)):
    try:
        content = documentation(Schema.model_validate(row.schema), row.name, row.description, kind)
    except ValueError as problem:
        raise HTTPException(422, str(problem)) from problem
    return {"content": content}


@router.get("/projects/{project_id}/versions")
def versions(row: Project = Depends(read_project), db: Session = Depends(get_db)):
    return [projects.snapshot_data(item, False) for item in projects.version_rows(db, row)]


@router.post("/projects/{project_id}/versions", status_code=201)
def version(payload: Snapshot, row: Project = Depends(edit_project), db: Session = Depends(get_db)):
    if row.revision != payload.revision:
        raise HTTPException(409, "The working schema changed before the snapshot was created")
    number = db.execute(
        update(Project)
        .where(Project.id == row.id, Project.revision == payload.revision, Project.next_version <= 100)
        .values(next_version=Project.next_version + 1)
        .returning(Project.next_version)
    ).scalar_one_or_none()
    if number is None:
        raise HTTPException(409, "The revision changed or the project reached the 100-version limit")
    result = projects.append_version(db, row, number - 1, payload.name, payload.description, row.schema, row.layout)
    db.commit()
    return projects.snapshot_data(result)


@router.get("/projects/{project_id}/versions/{version_id}")
def inspect(version_id: str, row: Project = Depends(read_project), db: Session = Depends(get_db)):
    return projects.snapshot_data(projects.require_version(db, row, version_id))


@router.post("/projects/{project_id}/versions/{version_id}/restore")
def restore(version_id: str, payload: Revision, row: Project = Depends(edit_project), db: Session = Depends(get_db)):
    snapshot = projects.require_version(db, row, version_id)
    projects.write_revision(db, row, payload.revision, schema=snapshot.schema, layout=snapshot.layout)
    db.commit()
    return projects.project_data(row)


@router.post("/projects/{project_id}/compare")
@router.post("/projects/{project_id}/migration")
def structural_operation(
    payload: CompareRequest, request: Request, row: Project = Depends(edit_project), db: Session = Depends(get_db)
):
    def load(source: str):
        return Schema.model_validate(row.schema if source == "working" else projects.require_version(db, row, source).schema)

    try:
        action = migration if request.url.path.endswith("/migration") else compare
        return action(load(payload.before), load(payload.after), payload.mappings)
    except ValueError as problem:
        raise HTTPException(422, str(problem)) from problem
