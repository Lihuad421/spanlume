"""Loopback-only OTLP/HTTP intake, query endpoints and revision notifications."""

from __future__ import annotations

import asyncio
import sqlite3
import time
from dataclasses import asdict
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import __version__, otlp
from .budget import frontier
from .demo import export_example, export_wire, seed
from .insights import overview
from .model import Space, clean, valid_id
from .replay import Policy, cohort
from .store import Changed, Filter, Store

STATIC = Path(__file__).resolve().parent / "static"
LimitName = Annotated[str, Field(min_length=1, max_length=72)]
Reduction = Annotated[int, Field(ge=0, le=100, strict=True)]
ShortID = Annotated[str, Field(pattern=r"^([a-f0-9]{16})?$")]


class Projection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    targets: dict[LimitName, Reduction] = Field(default_factory=dict, max_length=12)
    policy: Policy = "compact"
    slo: int = Field(default=600_000, ge=1, le=86_400_000_000)


class Budget(Projection):
    focus: LimitName


class Note(Projection):
    title: str = Field(min_length=1, max_length=100)
    body: str = Field(min_length=1, max_length=6000)
    state: Literal["open", "verified", "closed"] = "open"
    sid: ShortID = ""
    revision: int = Field(default=0, ge=0, le=1_000_000)

    @field_validator("title", "body")
    @classmethod
    def nonempty(cls, value):
        if not value.strip():
            raise ValueError("Required")
        return value.strip()


def filters(
    space: Space = "demo",
    q: str = Query("", max_length=125),
    service: str = Query("", max_length=72),
    operation: str = Query("", max_length=140),
    release: str = Query("", max_length=40),
    outcome: Literal["all", "error", "ok", "invalid", "replay"] = "all",
    minimum: int = Query(0, ge=0, le=86_400_000_000),
    after: int = Query(0, ge=0, le=9_223_372_000_000),
    before: int = Query(0, ge=0, le=9_223_372_000_000),
) -> Filter:
    if after and before and before <= after:
        raise HTTPException(422, "Invalid time range")
    return Filter(space, q, service, operation, release, outcome, minimum, after, before)


Selection = Annotated[Filter, Depends(filters)]


def write_error(media: str, issue: otlp.WireError):
    headers = {"Retry-After": "2"} if issue.code == 503 else {}
    return Response(
        content=otlp.failure(media, issue), status_code=issue.code, media_type=media, headers=headers
    )


def create_app(path: Path, *, demo: bool = True) -> FastAPI:
    store = Store(path)
    if demo:
        seed(store)
    app = FastAPI(
        title="Spanlume",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url="/api/schema.json",
    )
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"], www_redirect=False
    )

    @app.middleware("http")
    async def local_page(request: Request, call_next):
        # Reject cross-origin browser writes. CLI exporters send no Origin.
        origin = request.headers.get("origin")
        if origin and origin != f"http://{request.headers.get('host', '')}":
            return JSONResponse({"detail": "Cross-origin request denied"}, 403)
        if request.headers.get("sec-fetch-site") == "cross-site":
            return JSONResponse({"detail": "Local requests only"}, 403)
        if request.method in ("PUT", "POST", "PATCH") and request.url.path.startswith("/api/"):
            length = request.headers.get("content-length", "")
            if not length.isdigit() or len(length) > 6 or int(length) > 64 * 1024:
                return JSONResponse({"detail": "Provide a JSON body up to 64 KiB"}, 413)
            if request.headers.get("content-type", "").split(";")[0].strip().lower() != otlp.JSON:
                return JSONResponse({"detail": "JSON required"}, 415)
        resp = await call_next(request)
        resp.headers.update(
            {
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "Cross-Origin-Resource-Policy": "same-origin",
                "X-Frame-Options": "DENY",
                "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
                "Cache-Control": "no-store",
            }
        )
        return resp

    @app.exception_handler(RequestValidationError)
    def malformed(_: Request, exc: RequestValidationError):
        return JSONResponse(
            {
                "detail": "Invalid request",
                "fields": [str(e["loc"][-1]) for e in exc.errors()[:6] if e["loc"]],
            },
            422,
        )

    @app.exception_handler(Changed)
    def conflict(_: Request, exc: Changed):
        return JSONResponse({"detail": "Version conflict", "latest": exc.latest}, 409)

    @app.exception_handler(KeyError)
    def missing(_: Request, exc: KeyError):
        return JSONResponse({"detail": "Record not found"}, 404)

    @app.exception_handler(sqlite3.OperationalError)
    def unavailable(_: Request, exc):
        return JSONResponse({"detail": "Storage unavailable"}, 503, headers={"Retry-After": "2"})

    @app.get("/healthz")
    def health():
        return {"ok": True, "version": __version__, "revision": store.revision("local")}

    @app.post("/v1/traces", response_class=Response)
    async def collect(request: Request):
        media = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if media not in (otlp.JSON, otlp.PROTO):
            return write_error(otlp.JSON, otlp.WireError("Expected OTLP JSON or binary protobuf", 415))
        encoding = request.headers.get("content-encoding", "").strip().lower()
        buf = bytearray()
        try:
            async for chunk in request.stream():
                if len(buf) + len(chunk) > otlp.MAX_BODY:
                    raise otlp.WireError("Request exceeds 4 MiB", 413)
                buf.extend(chunk)
            batch = await run_in_threadpool(otlp.decode, bytes(buf), media, encoding)
            receipt = await run_in_threadpool(store.ingest, "local", batch.spans, batch.rejected)
        except otlp.WireError as exc:
            return write_error(media, exc)
        except sqlite3.OperationalError:
            return write_error(media, otlp.WireError("Storage temporarily unavailable", 503))
        return Response(
            otlp.response(media, receipt.rejected),
            media_type=media,
            headers={"X-Spanlume-" + key: str(value) for key, value in asdict(receipt).items()},
        )

    @app.get("/api/info")
    def info(space: Space = "demo"):
        return {**store.info(space), "version": __version__, "demo": demo}

    @app.get("/api/traces")
    def traces(
        selection: Selection,
        order: Literal["recent", "slow", "errors"] = "recent",
        limit: int = Query(40, ge=1, le=150),
        offset: int = Query(0, ge=0, le=12000),
    ):
        return store.browse(selection, order, limit, offset)

    @app.get("/api/overview")
    def dashboard(selection: Selection):
        return overview(store.sample(selection))

    @app.post("/api/replay")
    def project(selection: Selection, model: Projection):
        subset = store.sample(selection)
        return {
            **cohort(subset.traces, model.targets, model.slo),
            "targets": model.targets,
            "revision": subset.revision,
            "matched": subset.matched,
        }

    @app.post("/api/budget")
    def solve_budget(selection: Selection, model: Budget):
        if model.focus not in model.targets:
            raise HTTPException(422, "Choose a target service")
        subset = store.sample(selection)
        return {
            **frontier(subset.traces, model.targets, model.focus, model.slo),
            "revision": subset.revision,
            "matched": subset.matched,
        }

    def trace(space, tid):
        if not valid_id(tid, 32):
            raise KeyError("trace")
        return store.get(space, tid)

    @app.get("/api/trace/{tid}")
    def detail(tid: str, space: Space = "demo"):
        return trace(space, tid).document()

    @app.post("/api/trace/{tid}/replay")
    def preview(tid: str, model: Projection, space: Space = "demo"):
        return trace(space, tid).document(model.targets, model.policy)

    @app.get("/api/trace/{tid}/export")
    def export(tid: str, space: Space = "demo"):
        t = trace(space, tid)
        return JSONResponse(
            export_wire(list(t.by.values())),
            headers={"Content-Disposition": f'attachment; filename="{tid}.json"'},
        )

    @app.get("/api/example")
    def example():
        return export_example()

    @app.get("/api/notes")
    def notes(
        space: Space = "demo",
        tid: str = Query("", max_length=32),
        note_id: str = Query("", max_length=32),
    ):
        return store.notes(space, note_id, tid)

    @app.post("/api/trace/{tid}/notes")
    def create_note(
        tid: str, note: Note, space: Space = "demo", note_id: str = Query("", max_length=32)
    ):
        title = clean(note.title, 100)
        if not title:
            raise HTTPException(422, "Invalid title")
        value = note.model_dump(exclude={"revision"})
        value["title"] = title
        try:
            return store.note(space, tid, value, note_id, note.revision)
        except ValueError as exc:
            raise HTTPException(422, "Invalid notebook target") from exc

    @app.get("/api/events", response_class=StreamingResponse)
    async def events(request: Request, space: Space = "demo", after: int = Query(0, ge=0)):
        async def stream():
            last = after
            keepalive = time.monotonic()
            yield "retry: 3000\n\n"
            while not await request.is_disconnected():
                current = await run_in_threadpool(store.revision, space)
                if current != last:
                    yield f"id: {current}\nevent: revision\ndata: {current}\n\n"
                    last = current
                if time.monotonic() - keepalive > 18:
                    yield ": still connected\n\n"
                    keepalive = time.monotonic()
                await asyncio.sleep(1.25)

        return StreamingResponse(
            stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"}
        )

    @app.get("/", include_in_schema=False)
    def index():
        if not (STATIC / "index.html").exists():
            return JSONResponse({"detail": "Build the frontend with npm run build"}, 503)
        return FileResponse(STATIC / "index.html")

    @app.get("/assets/{name}", include_in_schema=False)
    def assets(name: str):
        types = {"app.js": "text/javascript", "app.css": "text/css", "licenses.txt": "text/plain"}
        if name not in types or not (STATIC / name).is_file():
            raise KeyError("asset")
        return FileResponse(STATIC / name, media_type=types[name])

    return app
