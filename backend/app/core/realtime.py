"""Real-time push to signed-in staff over WebSocket (/api/ws).

Producers call `queue(db, tenant_id, branch_id, event)` inside a normal request. The event is held on the SQLAlchemy
session and only sent after that transaction COMMITS (rolled-back work never alerts anyone). Sync endpoints run in
FastAPI's thread pool, so delivery hops onto the event loop with `call_soon_threadsafe`.

Each event carries the permission a listener needs (`need`), so a chef never receives billing requests and a waiter
never receives kitchen tickets. Delivery is in-process: with several web workers, run one worker (Render's default
WEB_CONCURRENCY=1) — the pages also keep a slow polling fallback, so nothing is lost if a socket drops.
"""
import asyncio
import json
import logging
import uuid
from dataclasses import dataclass, field

from sqlalchemy import event as sa_event
from sqlalchemy.orm import Session

log = logging.getLogger("restonex.realtime")


@dataclass(eq=False)
class Conn:
    send: object  # async callable(str)
    tenant_id: uuid.UUID
    branch_id: uuid.UUID | None
    user_id: uuid.UUID
    perms: frozenset = field(default_factory=frozenset)
    loop: asyncio.AbstractEventLoop | None = None  # the loop that owns this socket


class Hub:
    def __init__(self):
        self.conns: set[Conn] = set()
        self.loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    def add(self, c: Conn) -> None:
        if c.loop is None:
            c.loop = asyncio.get_running_loop()
        self.conns.add(c)

    def remove(self, c: Conn) -> None:
        self.conns.discard(c)

    def _targets(self, tenant_id, branch_id, need: str | None):
        for c in list(self.conns):
            if c.tenant_id != tenant_id:
                continue
            if branch_id is not None and c.branch_id is not None and c.branch_id != branch_id:
                continue
            if need and need not in c.perms:
                continue
            yield c

    async def _send(self, c: Conn, text: str) -> None:
        try:
            await c.send(text)
        except Exception:  # closed socket: drop it, the client reconnects
            self.remove(c)

    def publish(self, tenant_id, branch_id, payload: dict) -> None:
        """Thread-safe fire-and-forget delivery: each socket is written on its own event loop."""
        text = json.dumps(payload, default=str)
        for c in self._targets(tenant_id, branch_id, payload.get("need")):
            loop = c.loop or self.loop
            if loop is None or loop.is_closed():
                self.remove(c)
                continue
            try:
                asyncio.run_coroutine_threadsafe(self._send(c, text), loop)
            except RuntimeError:
                log.debug("socket loop unavailable; event dropped (polling fallback will catch up)")


hub = Hub()

_KEY = "realtime_pending"


def queue(db: Session, tenant_id, branch_id, payload: dict) -> None:
    """Send `payload` to matching staff once the current transaction commits."""
    db.info.setdefault(_KEY, []).append((tenant_id, branch_id, payload))


@sa_event.listens_for(Session, "after_commit")
def _flush_after_commit(session: Session) -> None:
    for tenant_id, branch_id, payload in session.info.pop(_KEY, []):
        hub.publish(tenant_id, branch_id, payload)


@sa_event.listens_for(Session, "after_rollback")
def _drop_after_rollback(session: Session) -> None:
    session.info.pop(_KEY, None)
