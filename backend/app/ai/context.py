"""Immutable, request-scoped security context for the AI Copilot.

Built only from the verified staff session (JWT → staff user → role → permissions → tenant). Nothing the LLM,
the voice transcript, MCP tool arguments or the browser supplies can change the tenant, user, role or branch scope.
The context travels through a ContextVar, so concurrent requests never share it (no mutable globals).
"""
import uuid
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import Actor, ApiError
from app.models import Branch, Tenant

FINANCIAL = "insights.financial"
USE = "insights.use"


@dataclass(frozen=True)
class AISecurityContext:
    request_id: str
    session_id: str
    user_id: uuid.UUID
    user_name: str
    tenant_id: uuid.UUID
    restaurant_name: str
    plan: str
    role_key: str
    permissions: frozenset[str]
    branch_ids: tuple[uuid.UUID, ...]          # branches this request may read (already authorized)
    authorized_branch_ids: tuple[uuid.UUID, ...]  # every branch the user may select
    branch_names: dict = field(default_factory=dict, hash=False, compare=False)
    timezone: str = "Asia/Dhaka"
    language: str = "bn"

    def can(self, perm: str) -> bool:
        return perm in self.permissions

    @property
    def scope_label(self) -> str:
        names = [self.branch_names.get(b, "") for b in self.branch_ids]
        return ", ".join(n for n in names if n) or "—"


_CURRENT: ContextVar[AISecurityContext | None] = ContextVar("restonex_ai_context", default=None)


def current_context() -> AISecurityContext:
    ctx = _CURRENT.get()
    if ctx is None:  # fail closed: no verified context → no data access
        raise PermissionError("No verified AI security context for this request")
    return ctx


@contextmanager
def bind_context(ctx: AISecurityContext):
    token = _CURRENT.set(ctx)
    try:
        yield ctx
    finally:
        _CURRENT.reset(token)


def authorized_branches(db: Session, actor: Actor) -> list[Branch]:
    """Owners/finance see every branch of their tenant; everyone else only the branch on their account."""
    all_branches = db.scalars(select(Branch).where(Branch.tenant_id == actor.tenant_id, Branch.is_active.is_(True))
                              .order_by(Branch.created_at)).all()
    if actor.role.key in ("owner", "accountant") or actor.user.branch_id is None:
        return list(all_branches)
    return [b for b in all_branches if b.id == actor.user.branch_id]


def build_context(db: Session, actor: Actor, *, request_id: str, session_id: str, requested_branch: str | None,
                  language: str = "bn") -> AISecurityContext:
    if not actor.can(USE):
        raise ApiError(403, "PERMISSION_DENIED", "এই তথ্যটি দেখার জন্য আপনার প্রয়োজনীয় অনুমতি নেই।")
    branches = authorized_branches(db, actor)
    if not branches:
        raise ApiError(403, "PERMISSION_DENIED", "এই তথ্যটি দেখার জন্য আপনার প্রয়োজনীয় অনুমতি নেই।")
    allowed = {b.id: b for b in branches}
    if requested_branch in (None, "", "all"):
        scope = tuple(allowed) if requested_branch == "all" or len(allowed) == 1 else (actor.branch_id if actor.branch_id in allowed else branches[0].id,)
    else:
        try:
            wanted = uuid.UUID(str(requested_branch))
        except ValueError:
            raise ApiError(400, "VALIDATION_FAILED", "Invalid branch")
        if wanted not in allowed:  # IDOR guard: a branch of another tenant (or not yours) is simply refused
            raise ApiError(403, "PERMISSION_DENIED", "এই তথ্যটি দেখার জন্য আপনার প্রয়োজনীয় অনুমতি নেই।")
        scope = (wanted,)
    tenant = db.get(Tenant, actor.tenant_id)
    return AISecurityContext(
        request_id=request_id, session_id=session_id, user_id=actor.user.id, user_name=actor.user.full_name,
        tenant_id=actor.tenant_id, restaurant_name=tenant.name, plan=tenant.plan, role_key=actor.role.key,
        permissions=frozenset(actor.perms), branch_ids=tuple(scope), authorized_branch_ids=tuple(allowed),
        branch_names={b.id: b.name for b in branches}, timezone=branches[0].timezone or "Asia/Dhaka",
        language="en" if language == "en" else "bn",
    )
