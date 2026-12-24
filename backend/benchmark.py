"""Reproducible database design workload with 100 tables and 200 relationships."""

import argparse
import json
import os
import platform
import statistics
from pathlib import Path
from time import perf_counter_ns

from app.compare import compare
from app.ddl import ddl
from app.migration import migration
from app.schema import Column, Constraint, Index, IndexColumn, Schema, Table
from app.sql_import import preview
from app.validation import validate


def synthetic():
    tables = []
    for i in range(100):
        name = f"entity_{i:03}"
        columns = [
            Column(
                id=f"c_{i}_{j}",
                name=("id", "parent_id", "related_id")[j] if j < 3 else f"attribute_{j}",
                type="BIGINT" if j < 3 else "TEXT",
                nullable=j != 0,
            )
            for j in range(10)
        ]
        keys = [Constraint(id=f"pk_{i}", kind="primary", name=f"{name}_pkey", columns=[columns[0].id])]
        for offset in (1, 2):
            target = (i - offset) % 100
            keys.append(
                Constraint(
                    id=f"fk_{i}_{offset}",
                    kind="foreign",
                    name=f"{name}_ref_{offset}",
                    columns=[columns[offset].id],
                    target=f"t_{target}",
                    target_columns=[f"c_{target}_0"],
                )
            )
        tables.append(Table(id=f"t_{i}", name=name, columns=columns, constraints=keys))
    return Schema(tables=tables)


def measure(fn, repeats):
    fn()
    timings = []
    for _ in range(repeats):
        start = perf_counter_ns()
        fn()
        timings.append((perf_counter_ns() - start) / 1e6)
    return {"median_ms": round(statistics.median(timings), 2), "min_ms": round(min(timings), 2), "max_ms": round(max(timings), 2)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=10)
    parser.add_argument("--fixture", type=Path)
    options = parser.parse_args()
    initial = synthetic()
    sql = ddl(initial)
    assert preview(sql)["health"]["errors"] == 0
    target = initial.model_copy(deep=True)
    target.tables[0].columns[-1].name = "renamed_attribute"
    for i, table in enumerate(target.tables[:20]):
        table.indexes.append(Index(id=f"i_{i}", name=f"idx_{i}", columns=[IndexColumn(column=table.columns[1].id)]))
    if options.fixture:
        backup = {
            "backup_version": 1,
            "project": {"name": "Synthetic benchmark"},
            "schema": initial.model_dump(),
            "layout": {t.id: {"x": (i % 10) * 275, "y": (i // 10) * 345} for i, t in enumerate(initial.tables)},
            "versions": [],
        }
        options.fixture.write_text(json.dumps(backup), encoding="utf-8")
    print(
        json.dumps(
            {
                "environment": {
                    "os": platform.platform(),
                    "cpu": os.environ.get("PROCESSOR_IDENTIFIER") or platform.processor(),
                    "python": platform.python_version(),
                    "logical_cores": os.cpu_count(),
                },
                "workload": {
                    "tables": 100,
                    "columns": 1000,
                    "foreign_keys": 200,
                    "ddl_bytes": len(sql.encode()),
                    "repeats": options.repeats,
                },
                "results": {
                    "parse": measure(lambda: preview(sql), options.repeats),
                    "validate": measure(lambda: validate(initial), options.repeats),
                    "compare": measure(lambda: compare(initial, target), options.repeats),
                    "plan_forward_and_reverse": measure(lambda: migration(initial, target), options.repeats),
                },
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
