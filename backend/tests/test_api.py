import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import Settings
from app.db import Base, User
from app.main import create_app

ORIGIN = "http://testserver"
PASSWORD = "correct-horse-example-12"


@pytest.fixture
def app(tmp_path):
    database = tmp_path / "api.sqlite"
    instance = create_app(Settings(database_url=f"sqlite:///{database.as_posix()}", origins=(ORIGIN,), secure_cookies=False))
    Base.metadata.create_all(instance.state.engine)
    yield instance
    instance.state.engine.dispose()


def register(client, email="owner@example.test"):
    response = client.post(
        "/api/auth/register",
        json={"email": email, "password": PASSWORD},
        headers={"origin": ORIGIN, "x-schemaflow-csrf": "anonymous"},
    )
    assert response.status_code == 201, response.text
    assert "HttpOnly" in response.headers["set-cookie"]
    return {"origin": ORIGIN, "x-schemaflow-csrf": response.json()["csrf"]}


def test_auth_project_isolation_password_and_delete(app):
    owner = TestClient(app)
    outsider = TestClient(app)
    assert owner.get("/api/projects").status_code == 401
    owner_h = register(owner)
    outsider_h = register(outsider, "outsider@example.test")
    result = owner.post("/api/projects", json={"name": "Private"}, headers=owner_h)
    assert result.status_code == 201
    target = "/api/projects/" + result.json()["id"]
    assert (
        owner.post("/api/projects", json={"name": "CSRF"}, headers={**owner_h, "origin": "https://elsewhere.test"}).status_code
        == 403
    )
    assert owner.delete(target, headers={"origin": ORIGIN, "x-schemaflow-csrf": "invalid"}).status_code == 403
    assert outsider.get(target).status_code == 404
    assert outsider.get(target + "/backup").status_code == 404
    assert outsider.delete(target, headers=outsider_h).status_code == 404
    assert outsider.get("/api/projects").json() == []
    with app.state.sessions() as db:
        assert all(row.password.startswith("$argon2id$") for row in db.scalars(select(User)))
    new = "replacement-password-example"
    rotated = owner.put("/api/auth/password", json={"password": PASSWORD, "new_password": new}, headers=owner_h)
    assert rotated.status_code == 200
    owner_h["x-schemaflow-csrf"] = rotated.json()["csrf"]
    response = owner.request("DELETE", "/api/auth/account", json={"password": new}, headers=owner_h)
    assert response.status_code == 204
    assert owner.get("/api/auth/session").status_code == 401


def test_revisions_versions_backup_and_real_dashboard(app):
    client = TestClient(app)
    csrf = register(client)
    row = client.post("/api/examples/commerce", headers=csrf).json()
    path = "/api/projects/" + row["id"]
    working = {name: row[name] for name in ("schema", "layout", "revision")}
    working["schema"]["tables"][0]["name"] = "clients"
    assert client.put(path + "/working", json=working, headers=csrf).json() == {"revision": 2}
    assert client.put(path + "/working", json=working, headers=csrf).status_code == 409
    version = client.post(path + "/versions", json={"revision": 2, "name": "Customer rename"}, headers=csrf).json()
    assert version["number"] == 4
    assert len(version["content_hash"]) == 64
    stored = client.get(path + "/versions/" + version["id"]).json()
    assert stored["schema"]["tables"][0]["name"] == "clients"
    oldest = client.get(path + "/versions").json()[-1]
    restored = client.post(path + "/versions/" + oldest["id"] + "/restore", json={"revision": 2}, headers=csrf).json()
    assert restored["revision"] == 3
    assert restored["schema"]["tables"][0]["name"] == "customers"
    assert len(client.get(path + "/versions").json()) == 4
    backup = client.get(path + "/backup").json()
    copy = client.post("/api/projects/backup", json=backup, headers=csrf).json()
    assert copy["id"] != row["id"]
    assert copy["schema"] == restored["schema"]
    assert client.get("/api/dashboard").json()["projects"] == 2


def test_import_validation_and_size_bounds(app):
    client = TestClient(app)
    csrf = register(client)
    sql = "CREATE TABLE safe (id INT PRIMARY KEY); DELETE FROM safe;"
    preview = client.post("/api/import/preview", json={"sql": sql}, headers=csrf).json()
    assert preview["unsupported"] and preview["health"]["tables"] == 1
    assert client.post("/api/import/apply", json={"sql": sql}, headers=csrf).status_code == 422
    assert client.post("/api/import/apply", json={"sql": sql, "acknowledge": True}, headers=csrf).status_code == 200
    assert client.get("/api/auth/session").status_code == 200
    assert client.post("/api/import/preview", json={"sql": "x" * 240001}, headers=csrf).status_code == 422
    assert client.post("/api/import/preview", json={"sql": "x" * (2 * 1024 * 1024)}, headers=csrf).status_code == 413
    backup = client.get("/api/projects").json()[0]
    data = client.get("/api/projects/" + backup["id"] + "/backup").json()
    data["schema"]["tables"][0]["constraints"][0]["columns"] = ["missing"]
    assert client.post("/api/projects/backup", json=data, headers=csrf).status_code == 422
    assert client.post("/api/projects/backup", json={**data, "owner_id": "untrusted"}, headers=csrf).status_code == 422
