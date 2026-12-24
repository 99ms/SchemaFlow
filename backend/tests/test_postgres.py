import os
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql
from sqlalchemy import create_engine, inspect

from app.ddl import ddl
from app.demos import example
from app.migration import migration
from tests.test_schema import import_schema


@pytest.fixture
def postgres_database():
    dsn = os.getenv("POSTGRES_TEST_DSN")
    if not dsn:
        pytest.skip("Set POSTGRES_TEST_DSN to an administrative connection on a disposable PostgreSQL server")
    database = "schemaflow_test_" + uuid4().hex
    with psycopg.connect(dsn, autocommit=True) as connection:
        connection.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database)))
        config = psycopg.conninfo.conninfo_to_dict(dsn)
        config["dbname"] = database

        def connect():
            return psycopg.connect(**config)

        try:
            with connect() as test_connection:
                test_connection.autocommit = True
                yield test_connection, connect
        finally:
            connection.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(database)))


@pytest.mark.postgres
def test_real_postgres_migration_with_representative_data(postgres_database):
    database, connect = postgres_database
    demo = example("commerce")
    seed, rollout, cleanup = [version.document for version in demo.versions]
    database.execute(ddl(seed))
    database.execute("INSERT INTO products (sku, name, unit_price) VALUES ('clip-01', 'Binder clip', 4.25)")
    database.execute("INSERT INTO customers (email, full_name, created_at) VALUES ('p@example.test', 'Portfolio Buyer', now())")
    forward = migration(seed, rollout)["forward"]["sql"]
    assert forward
    database.execute(forward)
    assert database.execute("SELECT title FROM products WHERE sku = 'clip-01'").fetchone() == ("Binder clip",)
    with pytest.raises(psycopg.errors.CheckViolation):
        database.execute("INSERT INTO products (sku, title, unit_price) VALUES ('bad', 'Invalid amount', -1)")
    result = migration(rollout, cleanup)
    database.execute(result["forward"]["sql"])
    assert database.execute("SELECT email FROM customers").fetchone() == ("p@example.test",)
    engine = create_engine("postgresql+psycopg://", creator=connect)
    try:
        inspector = inspect(engine)
        for table in cleanup.tables:
            assert {col["name"] for col in inspector.get_columns(table.name, table.namespace)} == {
                col.name for col in table.columns
            }
            assert {key["name"] for key in inspector.get_foreign_keys(table.name, table.namespace)} == {
                part.name for part in table.constraints if part.kind == "foreign"
            }
            assert {
                key["name"] for key in inspector.get_indexes(table.name, table.namespace) if not key.get("duplicates_constraint")
            } == {part.name for part in table.indexes}
    finally:
        engine.dispose()
    assert result["reverse"]["sql"] is None
    assert any("backfill" in operation["review"] for operation in result["reverse"]["operations"])
    database.execute(migration(rollout, seed)["forward"]["sql"])
    assert database.execute("SELECT name FROM products WHERE sku = 'clip-01'").fetchone() == ("Binder clip",)


@pytest.mark.postgres
def test_real_postgres_move_and_type_changes_across_foreign_key(postgres_database):
    database, _ = postgres_database
    before = import_schema("""
        CREATE SCHEMA app;
        CREATE TABLE app.parent (id INT PRIMARY KEY);
        CREATE TABLE app.child (id INT PRIMARY KEY, parent_id INT REFERENCES app.parent);
    """)
    after = before.model_copy(deep=True)
    after.namespaces.append("archive")
    parent, child = after.tables
    parent.namespace = "archive"
    parent.name = "parents"
    parent.columns[0].type = "BIGINT"
    child.columns[1].type = "BIGINT"
    database.execute(ddl(before))
    database.execute("INSERT INTO app.parent VALUES (42)")
    database.execute("INSERT INTO app.child VALUES (7, 42)")
    plan = migration(before, after)
    assert plan["forward"]["sql"]
    database.execute(plan["forward"]["sql"])
    joined = "SELECT c.id, p.id FROM app.child c JOIN archive.parents p ON c.parent_id = p.id"
    assert database.execute(joined).fetchone() == (7, 42)
    assert database.execute("SELECT pg_typeof(parent_id)::text FROM app.child").fetchone() == ("bigint",)
    assert plan["reverse"]["sql"]
    database.execute(plan["reverse"]["sql"])
    assert database.execute("SELECT id FROM app.parent").fetchone() == (42,)
