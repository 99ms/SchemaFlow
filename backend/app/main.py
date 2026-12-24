from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker

from .auth_routes import router as auth_router
from .config import Settings
from .project_routes import router as project_router
from .security import Limits


class BodyLimit:
    def __init__(self, app, limit):
        self.app = app
        self.limit = limit

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in {"POST", "PUT", "PATCH", "DELETE"}:
            await self.app(scope, receive, send)
            return
        # Bound bytes even when Content-Length is absent, for example chunked uploads.
        parts = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            parts.extend(message.get("body", b""))
            if len(parts) > self.limit:
                await JSONResponse({"detail": "Request is too large"}, status_code=413)(scope, receive, send)
                return
            if not message.get("more_body"):
                break
        complete = False

        async def body():
            nonlocal complete
            if complete:
                return await receive()
            complete = True
            return {"type": "http.request", "body": bytes(parts), "more_body": False}

        await self.app(scope, body, send)


def create_app(settings: Settings | None = None):
    settings = settings or Settings()
    engine = create_engine(settings.database_url, pool_pre_ping=True)
    if engine.dialect.name == "sqlite":

        @event.listens_for(engine, "connect")
        def foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

    app = FastAPI(title="SchemaFlow API", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    app.state.settings = settings
    app.state.engine = engine
    app.state.sessions = sessionmaker(engine)
    app.state.limits = Limits()
    app.add_middleware(BodyLimit, limit=settings.request_limit)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Content-Type", "X-SchemaFlow-CSRF"],
    )

    @app.middleware("http")
    async def response_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_, error):
        issues = [{"loc": item["loc"], "msg": item["msg"], "type": item["type"]} for item in error.errors()]
        return JSONResponse({"detail": issues}, status_code=422)

    @app.get("/api/health", tags=["Operations"])
    def readiness():
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return {"status": "ok"}

    app.include_router(auth_router)
    app.include_router(project_router)
    return app


app = create_app()
