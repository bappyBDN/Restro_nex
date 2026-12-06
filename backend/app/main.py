import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.core.config import settings
from app.core.db import engine
from app.routers import (alerts, insights, 
    auth, billing, customers, dashboard, finance, floor, inventory, mailbox, menu, orders, public, reservations, settings as settings_r, staff,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("restonex")


@asynccontextmanager
async def lifespan(app: FastAPI):
    import asyncio
    from app.core.realtime import hub
    hub.bind_loop(asyncio.get_running_loop())  # lets sync endpoints push real-time events after commit
    sched = None
    if settings.RUN_WORKER:
        from app import worker
        sched = worker.start()
        log.info("Background worker started")
    yield
    if sched:
        sched.shutdown(wait=False)


app = FastAPI(title="RestoNex API", version="1.0.0", lifespan=lifespan,
              description="Restaurant operating platform for Bangladesh — multi-tenant SaaS.")
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_list, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(HTTPException)
async def http_error(_: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "ERROR", "message": str(exc.detail)}
    return JSONResponse(status_code=exc.status_code, content={"error": detail})


@app.exception_handler(RequestValidationError)
async def validation_error(_: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    field = ".".join(str(p) for p in first.get("loc", [])[1:]) or "request"
    msg = f"{field}: {first.get('msg', 'invalid value')}"
    return JSONResponse(status_code=400, content={"error": {"code": "VALIDATION_FAILED", "message": msg,
                                                            "details": {"errors": exc.errors()[:5]}}}, )


@app.exception_handler(IntegrityError)
async def integrity_error(_: Request, exc: IntegrityError):
    log.warning("integrity error: %s", exc.orig)
    return JSONResponse(status_code=409, content={"error": {"code": "CONFLICT",
                                                            "message": "That conflicts with existing data — refresh and try again"}})


for r in (auth, staff, settings_r, menu, floor, orders, billing, public, reservations, customers, mailbox, inventory, finance, dashboard, insights, alerts):
    app.include_router(r.router, prefix="/api")


@app.get("/api/health")
def health():
    with engine.connect() as c:
        c.execute(text("select 1"))
    return {"ok": True, "service": "restonex", "db": "up"}


# Serve the built React app (frontend/dist) from the same origin when present.
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"error": {"code": "NOT_FOUND", "message": "Unknown API endpoint"}})
        target = DIST / full_path
        if full_path and target.is_file():
            return FileResponse(target)
        return FileResponse(DIST / "index.html")
