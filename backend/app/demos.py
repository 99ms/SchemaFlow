from functools import lru_cache

from .contracts import Backup, BackupVersion, Metadata
from .schema import Column, Constraint, Index, IndexColumn, Position, Schema, Table

EXAMPLES = {
    "commerce": (
        "E-commerce",
        "A storefront with customers, orders, catalog, payments, and inventory.",
        [
            ("customers", [("email", "VARCHAR"), ("full_name", "TEXT"), ("created_at", "TIMESTAMPTZ")], []),
            ("orders", [("status", "TEXT"), ("ordered_at", "TIMESTAMPTZ")], [("customer", "customers")]),
            ("products", [("sku", "VARCHAR"), ("name", "TEXT"), ("unit_price", "NUMERIC")], []),
            ("order_items", [("quantity", "INTEGER"), ("unit_price", "NUMERIC")], [("order", "orders"), ("product", "products")]),
            ("payments", [("amount", "NUMERIC"), ("paid_at", "TIMESTAMPTZ")], [("order", "orders")]),
            ("inventory", [("available", "INTEGER"), ("updated_at", "TIMESTAMPTZ")], [("product", "products")]),
        ],
    ),
    "projects": (
        "Project management",
        "Organize tasks, project membership, labels, and discussion.",
        [
            ("users", [("email", "TEXT")], []),
            ("projects", [("name", "TEXT")], [("owner", "users")]),
            ("tasks", [("title", "TEXT"), ("due_at", "DATE")], [("project", "projects")]),
            ("comments", [("body", "TEXT")], [("task", "tasks"), ("author", "users")]),
            ("labels", [("name", "TEXT")], [("project", "projects")]),
            ("task_assignments", [], [("task", "tasks"), ("user", "users")]),
        ],
    ),
    "issues": (
        "Issue tracking",
        "Track issues, their authors, comments, status changes, and tags.",
        [
            ("users", [("email", "TEXT")], []),
            ("projects", [("slug", "VARCHAR")], []),
            ("issues", [("title", "TEXT"), ("state", "TEXT")], [("project", "projects"), ("reporter", "users")]),
            ("issue_comments", [("body", "TEXT")], [("issue", "issues"), ("author", "users")]),
            ("status_history", [("status", "TEXT"), ("changed_at", "TIMESTAMPTZ")], [("issue", "issues")]),
            ("tags", [("label", "TEXT")], []),
            ("issue_tags", [], [("issue", "issues"), ("tag", "tags")]),
        ],
    ),
    "library": (
        "Library management",
        "Catalog books and authors, track loans, and handle reservations.",
        [
            ("books", [("isbn", "VARCHAR"), ("title", "TEXT")], []),
            ("authors", [("name", "TEXT")], []),
            ("members", [("email", "TEXT")], []),
            ("loans", [("due_date", "DATE")], [("book", "books"), ("member", "members")]),
            ("reservations", [("reserved_at", "TIMESTAMPTZ")], [("book", "books"), ("member", "members")]),
            ("book_authors", [], [("book", "books"), ("author", "authors")]),
        ],
    ),
}
COMPOSITE = {"order_items", "task_assignments", "issue_tags", "book_authors"}
UNIQUE = {"email", "sku", "isbn", "slug"}
COMMERCE_LAYOUT = {
    "payments": (0, 20),
    "order_items": (0, 252),
    "orders": (304, 80),
    "inventory": (304, 335),
    "customers": (614, 10),
    "products": (614, 258),
}


@lru_cache(maxsize=4)
def example(key: str) -> Backup:
    name, description, definitions = EXAMPLES[key]
    tables = {}
    layout = {}
    for i, (table_name, fields, refs) in enumerate(definitions):
        columns = [] if table_name in COMPOSITE else [Column(name="id", type="BIGINT", nullable=False, identity="BY DEFAULT")]
        columns += [Column(name=f"{source}_id", type="BIGINT", nullable=False) for source, _ in refs]
        columns += [Column(name=field, type=kind, nullable=field in {"paid_at", "due_at"}) for field, kind in fields]
        primary = columns[: len(refs)] if table_name in COMPOSITE else columns[:1]
        constraints = [Constraint(name=f"{table_name}_pkey", kind="primary", columns=[col.id for col in primary])]
        constraints += [
            Constraint(name=f"{table_name}_{col.name}_key", kind="unique", columns=[col.id])
            for col in columns
            if col.name in UNIQUE
        ]
        table = Table(name=table_name, columns=columns, constraints=constraints)
        tables[table_name] = table
        x, y = COMMERCE_LAYOUT[table_name] if key == "commerce" else ((i % 3) * 310, (i // 3) * 255)
        layout[table.id] = Position(x=x, y=y)
    for table_name, _, refs in definitions:
        table = tables[table_name]
        for source, remote in refs:
            local = next(col for col in table.columns if col.name == f"{source}_id")
            target = tables[remote]
            table.constraints.append(
                Constraint(
                    name=f"{table_name}_{source}_fkey",
                    kind="foreign",
                    columns=[local.id],
                    target=target.id,
                    target_columns=[target.columns[0].id],
                )
            )
            table.indexes.append(Index(name=f"{table_name}_{source}_idx", columns=[IndexColumn(column=local.id)]))
    schema = Schema(tables=list(tables.values()))
    versions = []
    if key == "commerce":
        seed = schema.model_copy(deep=True)
        seed.tables = [table for table in seed.tables if table.name != "inventory"]
        versions.append(
            BackupVersion(name="Initial storefront", description="First catalog and checkout schema.", schema=seed, layout=layout)
        )
        products = tables["products"]
        product_name = next(col for col in products.columns if col.name == "name")
        product_name.name = "title"
        products.indexes.append(Index(name="products_title_idx", columns=[IndexColumn(column=product_name.id)]))
        products.constraints.append(Constraint(name="products_price_check", kind="check", expression="unit_price >= 0"))
        versions.append(
            BackupVersion(
                name="Inventory rollout",
                description="Added inventory, renamed the product title, and indexed catalog search.",
                schema=schema.model_copy(deep=True),
                layout=layout,
            )
        )
        customers = tables["customers"]
        customers.columns = [col for col in customers.columns if col.name != "full_name"]
        versions.append(
            BackupVersion(
                name="Customer data cleanup", description="Removed the legacy full_name column.", schema=schema, layout=layout
            )
        )
    return Backup(
        backup_version=1,
        project=Metadata(name=f"{name} (example)", description=description),
        schema=schema,
        layout=layout,
        versions=versions,
    )
