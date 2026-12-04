"""Read-only, tenant-isolated database access for the AI Copilot.

Every AI query runs inside one transaction that is:
  * READ ONLY + REPEATABLE READ  → no writes possible, one consistent snapshot for multi-metric answers
  * statement_timeout-limited    → no runaway queries
  * executed as `restonex_ai_reader` (SELECT-only, NOBYPASSRLS) with app.tenant_id set
    → PostgreSQL row-level security hides every other restaurant's rows, even if a query forgot a filter.
Queries additionally filter tenant_id/branch_id explicitly (defence in depth).
"""
import logging
import re
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.core.config import settings
from app.core.db import engine
from .context import AISecurityContext

log = logging.getLogger("restonex.ai.db")
_ROLE_RE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


class AIDataError(Exception):
    """Database could not answer (timeout, connection, permission). Never replaced with a made-up value."""


@lru_cache(maxsize=1)
def ai_role_available() -> bool:
    role = settings.AI_DB_ROLE
    if not _ROLE_RE.match(role):
        return False
    try:
        with engine.connect() as c:
            return bool(c.execute(text("SELECT pg_has_role(current_user, :r, 'SET')"), {"r": role}).scalar())
    except Exception:  # noqa: BLE001
        log.warning("AI reader role %s is not usable — falling back to application-level tenant filters", role)
        return False


@contextmanager
def ai_read(ctx: AISecurityContext):
    try:
        with engine.connect() as conn:
            with conn.begin():
                conn.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
                conn.execute(text("SELECT set_config('statement_timeout', :ms, true)"), {"ms": str(int(settings.AI_QUERY_TIMEOUT_MS))})
                conn.execute(text("SELECT set_config('app.tenant_id', :t, true)"), {"t": str(ctx.tenant_id)})
                if ai_role_available():
                    conn.execute(text(f"SET LOCAL ROLE {settings.AI_DB_ROLE}"))
                yield conn
    except AIDataError:
        raise
    except PermissionError:
        raise
    except Exception as exc:  # noqa: BLE001 — surface as an honest data error, never a guess
        log.warning("AI read failed: %s", type(exc).__name__)
        raise AIDataError(str(type(exc).__name__)) from exc


def rows(conn: Connection, sql: str, **params) -> list[dict]:
    return [dict(r._mapping) for r in conn.execute(text(sql), params)]


def one(conn: Connection, sql: str, **params) -> dict:
    r = conn.execute(text(sql), params).first()
    return dict(r._mapping) if r else {}
