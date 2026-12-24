import os
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Settings:
    database_url: str = field(
        default_factory=lambda: os.getenv("DATABASE_URL", "postgresql+psycopg://schemaflow@localhost:5432/schemaflow")
    )
    origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(
            item.strip().rstrip("/")
            for item in os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://localhost:8080").split(",")
            if item.strip()
        )
    )
    secure_cookies: bool = field(default_factory=lambda: os.getenv("COOKIE_SECURE", "true").lower() == "true")
    session_hours: int = 24 * 7
    request_limit: int = 2 * 1024 * 1024
