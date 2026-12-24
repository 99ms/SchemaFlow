import hashlib
import secrets
import time
from collections import deque
from datetime import timedelta
from threading import Lock

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as Database

from .db import Session, User, utcnow

COOKIE = "schemaflow_session"
hasher = PasswordHasher(time_cost=2, memory_cost=32768, parallelism=2)
dummy = hasher.hash(secrets.token_urlsafe(32))


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def verify_password(stored: str, supplied: str) -> bool:
    try:
        return hasher.verify(stored, supplied)
    except VerificationError:
        return False


def get_db(request: Request):
    with request.app.state.sessions() as session:
        yield session


def origin_guard(request: Request):
    if request.headers.get("origin") not in request.app.state.settings.origins:
        raise HTTPException(403, "Request origin is not allowed")
    if not request.headers.get("x-schemaflow-csrf"):
        raise HTTPException(403, "CSRF header is required")


def session_user(request: Request, db: Database = Depends(get_db)) -> tuple[Session, User]:
    token = request.cookies.get(COOKIE)
    if token and len(token) <= 64:
        row = db.execute(
            select(Session, User)
            .join(User, User.id == Session.user_id)
            .where(Session.token_hash == digest(token), Session.expires_at > utcnow())
        ).first()
        if row:
            return row[0], row[1]
    raise HTTPException(401, "Sign in to continue")


def authenticated_write(request: Request, auth=Depends(session_user)) -> tuple[Session, User]:
    origin_guard(request)
    if not secrets.compare_digest(request.headers["x-schemaflow-csrf"].encode(), auth[0].csrf.encode()):
        raise HTTPException(403, "CSRF token is invalid")
    return auth


def open_session(db: Database, response: Response, user: User, request: Request):
    settings = request.app.state.settings
    token = secrets.token_urlsafe(32)
    row = Session(
        token_hash=digest(token),
        user_id=user.id,
        csrf=secrets.token_urlsafe(32),
        expires_at=utcnow() + timedelta(hours=settings.session_hours),
    )
    db.execute(delete(Session).where(Session.expires_at <= utcnow()))
    db.add(row)
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="lax",
        max_age=settings.session_hours * 3600,
        path="/",
    )
    return profile(row, user)


def profile(session: Session, user: User):
    return {"id": user.id, "email": user.email, "csrf": session.csrf, "preferences": user.preferences}


class Limits:
    """Bounded, process-local authentication rate limiting by client address."""

    def __init__(self):
        self.lock = Lock()
        self.attempts: dict[str, deque[float]] = {}

    def check(self, request: Request):
        key = request.client.host if request.client else "unknown"
        now = time.monotonic()
        with self.lock:
            if len(self.attempts) >= 4096:
                stale = [k for k, v in self.attempts.items() if v[-1] < now - 60]
                for entry in stale:
                    del self.attempts[entry]
                if len(self.attempts) >= 4096 and key not in self.attempts:
                    raise HTTPException(429, "Too many authentication attempts", headers={"Retry-After": "60"})
            attempts = self.attempts.setdefault(key, deque())
            while attempts and attempts[0] < now - 60:
                attempts.popleft()
            if len(attempts) >= 12:
                raise HTTPException(429, "Too many authentication attempts", headers={"Retry-After": "60"})
            attempts.append(now)
