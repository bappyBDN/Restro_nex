"""Real-time staff alerts: WebSocket feed + manager alert switches (Settings › Alerts & sounds)."""
import asyncio
import time
import uuid

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import SessionLocal, get_db
from app.core.deps import Actor, audit, current_actor, load_perms, require_any
from app.core.realtime import Conn, hub
from app.core.security import decode_token
from app.models import Branch, Role, StaffUser
from app.services import alerts

router = APIRouter(tags=["alerts"])

PING_SECONDS = 25  # keeps proxies (Render, nginx) from closing an idle socket
AUTH_TIMEOUT = 10


@router.get("/alerts/prefs")
def get_prefs(actor: Actor = Depends(current_actor)):
    """Every staff member reads these, so their screen knows which alerts to sound."""
    return {"prefs": alerts.prefs(actor.branch), "can_edit": actor.can("tasks.manage") or actor.can("settings.manage")}


class PrefsIn(BaseModel):
    waiter: bool | None = None
    cleaning: bool | None = None
    billing: bool | None = None
    kitchen: bool | None = None


@router.put("/alerts/prefs")
def set_prefs(body: PrefsIn, actor: Actor = Depends(require_any("tasks.manage", "settings.manage")), db: Session = Depends(get_db)):
    b = db.get(Branch, actor.branch_id)
    changed = []
    for key, col in alerts.PREF_COLUMNS.items():
        val = getattr(body, key)
        if val is not None and getattr(b, col) != val:
            setattr(b, col, val)
            changed.append(f"{key} {'on' if val else 'off'}")
    if changed:
        audit(db, actor.tenant_id, actor.user, "alerts.prefs", "Alerts: " + ", ".join(changed), "branch", b.id)
    alerts.prefs_changed(db, b)  # every save re-syncs all open staff screens
    db.commit()
    return {"ok": True, "prefs": alerts.prefs(b)}


def _authenticate(token: str | None) -> dict | None:
    """Same checks as current_actor (staff token, active account), done once when the socket opens."""
    payload = decode_token(token) if token else None
    if not payload or payload.get("kind") != "staff":
        return None
    with SessionLocal() as db:
        row = db.execute(select(StaffUser, Role).join(Role, Role.id == StaffUser.role_id)
                         .where(StaffUser.id == uuid.UUID(payload["sub"]))).first()
        if not row or not row[0].is_active:
            return None
        user, role = row
        branch_id = user.branch_id or db.scalars(
            select(Branch.id).where(Branch.tenant_id == user.tenant_id).order_by(Branch.created_at)).first()
        branch = db.get(Branch, branch_id)
        return {"user_id": user.id, "tenant_id": user.tenant_id, "branch_id": branch_id, "role": role.key,
                "perms": frozenset(load_perms(db, role.id)), "prefs": alerts.prefs(branch), "exp": payload.get("exp")}


@router.websocket("/ws")
async def staff_feed(ws: WebSocket):
    """Protocol: client sends {"type":"auth","token":...} first; server answers {"type":"hello"} then pushes
    task.new / order.new / prefs events. Close codes: 4401 = sign in again."""
    await ws.accept()
    hub.bind_loop(asyncio.get_running_loop())
    try:
        first = await asyncio.wait_for(ws.receive_json(), timeout=AUTH_TIMEOUT)
    except Exception:
        await ws.close(code=4401)
        return
    who = await run_in_threadpool(_authenticate, first.get("token") if isinstance(first, dict) and first.get("type") == "auth" else None)
    if not who:
        await ws.send_json({"type": "error", "code": "UNAUTHENTICATED"})
        await ws.close(code=4401)
        return

    conn = Conn(send=ws.send_text, tenant_id=who["tenant_id"], branch_id=who["branch_id"], user_id=who["user_id"], perms=who["perms"])
    hub.add(conn)
    await ws.send_json({"type": "hello", "user_id": str(who["user_id"]), "role": who["role"], "prefs": who["prefs"]})

    async def pinger():
        while True:
            await asyncio.sleep(PING_SECONDS)
            if who["exp"] and time.time() >= who["exp"]:  # token expired: make the client sign in again
                await ws.close(code=4401)
                return
            await ws.send_json({"type": "ping"})

    ping = asyncio.create_task(pinger())
    try:
        while True:
            await ws.receive_text()  # client pongs / keep-alives; content is ignored
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        ping.cancel()
        hub.remove(conn)
