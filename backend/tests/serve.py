"""Start the API for local browser tests."""

import os
from pathlib import Path

import uvicorn

from app.config import Settings
from app.db import Base
from app.main import create_app

if __name__ == "__main__":
    database_url = os.getenv("DATABASE_URL")
    if database_url is None:
        path = Path.cwd() / ".local-e2e.sqlite"
        database_url = "sqlite:///" + path.as_posix()
    app = create_app(Settings(database_url=database_url, origins=("http://127.0.0.1:5173",), secure_cookies=False))
    if app.state.engine.dialect.name == "sqlite":
        Base.metadata.create_all(app.state.engine)
    uvicorn.run(app, host="127.0.0.1", port=8000)
