"""Request context: authenticated staff actor, permission checks, tenant-scoped lookups, audit."""
import uuid
from dataclasses import dataclass, field
from typing import Any

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditLog, Branch, RolePermission, Role, StaffUser
from .db import get_db
from .security import decode_token, verify_password


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, message: str, details: dict | None = None):
        super().__init__(status_code=status_code, detail={"code": code, "message": message, "details": details or {}})


def not_found(what: str = "Resource") -> ApiError:
    # Also returned for cross-tenant IDs (AT-18) so existence never leaks.
    return ApiError(404, "NOT_FOUND", f"{what} not found")


@dataclass
class Actor:
    user: StaffUser
    role: Role
    branch: Branch
    perms: set[str] = field(default_factory=set)

    @property
    def tenant_id(self) -> uuid.UUID:
        return self.user.tenant_id

    @property
    def branch_id(self) -> uuid.UUID:
        return self.branch.id

    def can(self, perm: str) -> bool:
        return perm in self.perms


def load_perms(db: Session, role_id: uuid.UUID) -> set[str]:
    return set(db.scalars(select(RolePermission.permission_key).where(RolePermission.role_id == role_id)).all())


def current_actor(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> Actor:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise ApiError(401, "UNAUTHENTICATED", "Sign in required")
    payload = decode_token(authorization.split(" ", 1)[1])
    if not payload or payload.get("kind") != "staff":
        raise ApiError(401, "TOKEN_EXPIRED", "Session expired — please sign in again")
    row = db.execute(
        select(StaffUser, Role, Branch).join(Role, Role.id == StaffUser.role_id)
        .outerjoin(Branch, Branch.id == StaffUser.branch_id).where(StaffUser.id == uuid.UUID(payload["sub"]))
    ).first()
    if not row or not row[0].is_active:
        raise ApiError(401, "UNAUTHENTICATED", "Account disabled")
    user, role, branch = row
    if branch is None:
        branch = db.scalars(select(Branch).where(Branch.tenant_id == user.tenant_id).order_by(Branch.created_at)).first()
    return Actor(user=user, role=role, branch=branch, perms=load_perms(db, role.id))


def require(*perms: str):
    """Dependency factory: the actor must hold ALL listed permissions. Enforced server-side (FR-002)."""

    def dep(actor: Actor = Depends(current_actor)) -> Actor:
        missing = [p for p in perms if not actor.can(p)]
        if missing:
            raise ApiError(403, "PERMISSION_DENIED", f"Your role cannot do this ({', '.join(missing)})")
        return actor

    return dep


def require_any(*perms: str):
    def dep(actor: Actor = Depends(current_actor)) -> Actor:
        if not any(actor.can(p) for p in perms):
            raise ApiError(403, "PERMISSION_DENIED", "Your role cannot do this")
        return actor

    return dep


def get_owned(db: Session, model, obj_id: Any, tenant_id: uuid.UUID, what: str | None = None):
    try:
        oid = obj_id if isinstance(obj_id, uuid.UUID) else uuid.UUID(str(obj_id))
    except ValueError:
        raise not_found(what or model.__name__)
    obj = db.get(model, oid)
    if obj is None or getattr(obj, "tenant_id", None) != tenant_id:
        raise not_found(what or model.__name__)
    return obj


def approve_with_pin(db: Session, actor: Actor, pin: str | None, perm: str) -> StaffUser:
    """Four-eyes approval: if the actor lacks `perm`, a *different* user holding it must enter their PIN."""
    if actor.can(perm):
        return actor.user
    if not pin:
        raise ApiError(403, "APPROVAL_REQUIRED", "Manager approval needed — enter a manager PIN", {"permission": perm})
    candidates = db.scalars(
        select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id, StaffUser.is_active.is_(True),
                                StaffUser.pin_hash.is_not(None), StaffUser.id != actor.user.id)
    ).all()
    for u in candidates:
        if verify_password(pin, u.pin_hash) and perm in load_perms(db, u.role_id):
            return u
    raise ApiError(403, "APPROVAL_DENIED", "PIN not accepted for this approval")


def audit(db: Session, tenant_id: uuid.UUID, actor: StaffUser | None, action: str, summary: str,
          object_type: str | None = None, object_id: Any = None, data: dict | None = None) -> None:
    db.add(AuditLog(
        tenant_id=tenant_id, actor_id=actor.id if actor else None, actor_name=actor.full_name if actor else "System",
        action=action, object_type=object_type, object_id=str(object_id) if object_id else None,
        summary=summary[:300], data=data,
    ))
