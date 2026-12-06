"""Admin panel: staff accounts, roles and the permission matrix (role-based access)."""
from fastapi import APIRouter, Depends
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, get_owned, require
from app.core.security import hash_password
from app.models import FloorArea, Permission, Role, RolePermission, StaffArea, StaffUser

router = APIRouter(prefix="/staff", tags=["staff"])


def user_view(db: Session, u: StaffUser, roles: dict) -> dict:
    areas = db.scalars(select(StaffArea.area_id).where(StaffArea.user_id == u.id)).all()
    r = roles.get(u.role_id)
    return {"id": u.id, "full_name": u.full_name, "email": u.email, "phone": u.phone, "is_active": u.is_active,
            "role_id": u.role_id, "role_key": r.key if r else None, "role_name": r.name if r else None,
            "has_pin": bool(u.pin_hash), "area_ids": areas,
            "last_login_at": u.last_login_at.isoformat() if u.last_login_at else None}


@router.get("")
def list_staff(actor: Actor = Depends(require("staff.manage")), db: Session = Depends(get_db)):
    roles = {r.id: r for r in db.scalars(select(Role).where(Role.tenant_id == actor.tenant_id)).all()}
    users = db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id).order_by(StaffUser.full_name)).all()
    return [user_view(db, u, roles) for u in users]


class StaffIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    phone: str | None = None
    role_id: str
    password: str | None = Field(default=None, min_length=6)
    pin: str | None = Field(default=None, pattern=r"^\d{4,6}$")
    is_active: bool = True
    area_ids: list[str] = []


def _set_areas(db: Session, actor: Actor, user: StaffUser, area_ids: list[str]):
    for sa in db.scalars(select(StaffArea).where(StaffArea.user_id == user.id)).all():
        db.delete(sa)
    db.flush()
    for aid in area_ids:
        area = get_owned(db, FloorArea, aid, actor.tenant_id, "Area")
        db.add(StaffArea(user_id=user.id, area_id=area.id))


@router.post("")
def create_staff(body: StaffIn, actor: Actor = Depends(require("staff.manage")), db: Session = Depends(get_db)):
    role = get_owned(db, Role, body.role_id, actor.tenant_id, "Role")
    if db.scalar(select(StaffUser.id).where(StaffUser.tenant_id == actor.tenant_id, StaffUser.email == body.email.lower())):
        raise ApiError(409, "DUPLICATE", "A staff member with this email already exists")
    if not body.password:
        raise ApiError(400, "VALIDATION_FAILED", "Set a password for the new account")
    u = StaffUser(tenant_id=actor.tenant_id, full_name=body.full_name, email=body.email.lower(), phone=body.phone,
                  password_hash=hash_password(body.password), pin_hash=hash_password(body.pin) if body.pin else None,
                  role_id=role.id, branch_id=actor.branch_id, is_active=body.is_active)
    db.add(u)
    db.flush()
    _set_areas(db, actor, u, body.area_ids)
    audit(db, actor.tenant_id, actor.user, "staff.create", f"Added {u.full_name} as {role.name}", "staff_user", u.id)
    db.commit()
    return {"id": u.id}


@router.put("/{user_id}")
def update_staff(user_id: str, body: StaffIn, actor: Actor = Depends(require("staff.manage")), db: Session = Depends(get_db)):
    u = get_owned(db, StaffUser, user_id, actor.tenant_id, "Staff member")
    role = get_owned(db, Role, body.role_id, actor.tenant_id, "Role")
    if u.id == actor.user.id and (role.key != "owner" or not body.is_active):
        raise ApiError(400, "VALIDATION_FAILED", "You cannot remove your own owner access or deactivate yourself")
    changed_role = u.role_id != role.id
    u.full_name, u.email, u.phone, u.is_active, u.role_id = body.full_name, body.email.lower(), body.phone, body.is_active, role.id
    if body.password:
        u.password_hash = hash_password(body.password)
    if body.pin:
        u.pin_hash = hash_password(body.pin)
    _set_areas(db, actor, u, body.area_ids)
    audit(db, actor.tenant_id, actor.user, "staff.role_change" if changed_role else "staff.update",
          f"Updated {u.full_name}" + (f" → {role.name}" if changed_role else ""), "staff_user", u.id)
    db.commit()
    return {"ok": True}


@router.get("/roles")
def list_roles(actor: Actor = Depends(require("staff.manage")), db: Session = Depends(get_db)):
    roles = db.scalars(select(Role).where(Role.tenant_id == actor.tenant_id).order_by(Role.created_at)).all()
    out = []
    for r in roles:
        perms = db.scalars(select(RolePermission.permission_key).where(RolePermission.role_id == r.id)).all()
        count = len(db.scalars(select(StaffUser.id).where(StaffUser.role_id == r.id)).all())
        out.append({"id": r.id, "key": r.key, "name": r.name, "description": r.description, "home_view": r.home_view,
                    "is_system": r.is_system, "permissions": sorted(perms), "staff_count": count})
    return out


@router.get("/permissions")
def list_permissions(actor: Actor = Depends(require("staff.manage")), db: Session = Depends(get_db)):
    return [{"key": p.key, "module": p.module, "description": p.description}
            for p in db.scalars(select(Permission).order_by(Permission.module, Permission.key)).all()]


class RolePermsIn(BaseModel):
    permissions: list[str]


@router.put("/roles/{role_id}/permissions")
def set_role_permissions(role_id: str, body: RolePermsIn, actor: Actor = Depends(require("staff.manage")),
                         db: Session = Depends(get_db)):
    role = get_owned(db, Role, role_id, actor.tenant_id, "Role")
    if role.key == "owner":
        raise ApiError(400, "VALIDATION_FAILED", "The owner role always has full access")
    valid = set(db.scalars(select(Permission.key)).all())
    wanted = set(body.permissions) & valid
    for rp in db.scalars(select(RolePermission).where(RolePermission.role_id == role.id)).all():
        db.delete(rp)
    db.flush()
    for k in sorted(wanted):
        db.add(RolePermission(role_id=role.id, permission_key=k))
    audit(db, actor.tenant_id, actor.user, "role.permissions", f"{role.name}: {len(wanted)} permissions", "role", role.id,
          {"permissions": sorted(wanted)})
    db.commit()
    return {"ok": True}


class RoleIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    description: str | None = None
    home_view: str = "dashboard"
    permissions: list[str] = []


@router.post("/roles")
def create_role(body: RoleIn, actor: Actor = Depends(require("staff.manage")), db: Session = Depends(get_db)):
    import re
    key = re.sub(r"[^a-z0-9]+", "_", body.name.lower()).strip("_")[:40] or "role"
    if db.scalar(select(Role.id).where(Role.tenant_id == actor.tenant_id, Role.key == key)):
        raise ApiError(409, "DUPLICATE", "A role with this name already exists")
    r = Role(tenant_id=actor.tenant_id, key=key, name=body.name, description=body.description, home_view=body.home_view)
    db.add(r)
    db.flush()
    valid = set(db.scalars(select(Permission.key)).all())
    for k in set(body.permissions) & valid:
        db.add(RolePermission(role_id=r.id, permission_key=k))
    audit(db, actor.tenant_id, actor.user, "role.create", f"Created role {r.name}", "role", r.id)
    db.commit()
    return {"id": r.id}
