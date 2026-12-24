from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .contracts import Confirmation, Credentials, PasswordChange, UserPreferences
from .db import Session as LoginSession
from .db import User
from .schema import uid
from .security import (
    COOKIE,
    authenticated_write,
    dummy,
    get_db,
    hasher,
    open_session,
    origin_guard,
    profile,
    session_user,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Accounts"])


def attempt(request: Request):
    origin_guard(request)
    request.app.state.limits.check(request)


@router.post("/register", status_code=201, dependencies=[Depends(attempt)])
def register(body: Credentials, request: Request, response: Response, db: Session = Depends(get_db)):
    user = User(id=uid(), email=body.email, password=hasher.hash(body.password), preferences={"theme": "dark"})
    try:
        db.add(user)
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "This account could not be registered") from None
    return open_session(db, response, user, request)


@router.post("/login", dependencies=[Depends(attempt)])
def login(body: Credentials, request: Request, response: Response, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == body.email))
    matches = verify_password(user.password if user else dummy, body.password)
    if not user or not matches:
        raise HTTPException(401, "Email or password is incorrect")
    if hasher.check_needs_rehash(user.password):
        user.password = hasher.hash(body.password)
    return open_session(db, response, user, request)


@router.get("/session")
def identity(auth=Depends(session_user)):
    return profile(*auth)


@router.post("/logout", status_code=204)
def logout(response: Response, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    db.delete(auth[0])
    db.commit()
    response.delete_cookie(COOKIE, path="/")


@router.put("/preferences")
def preferences(body: UserPreferences, auth=Depends(authenticated_write), db: Session = Depends(get_db)):
    session, user = auth
    user.preferences = body.model_dump()
    db.commit()
    return profile(session, user)


@router.put("/password")
def change_password(
    body: PasswordChange, request: Request, response: Response, auth=Depends(authenticated_write), db: Session = Depends(get_db)
):
    request.app.state.limits.check(request)
    _, user = auth
    if not verify_password(user.password, body.password):
        raise HTTPException(403, "Current password is incorrect")
    user.password = hasher.hash(body.new_password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
    return open_session(db, response, user, request)


@router.delete("/account", status_code=204)
def remove_account(
    body: Confirmation, request: Request, response: Response, auth=Depends(authenticated_write), db: Session = Depends(get_db)
):
    request.app.state.limits.check(request)
    _, user = auth
    if not verify_password(user.password, body.password):
        raise HTTPException(403, "Current password is incorrect")
    db.delete(user)
    db.commit()
    response.delete_cookie(COOKIE, path="/")
