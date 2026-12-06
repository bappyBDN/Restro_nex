from fastapi import APIRouter, Depends
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, current_actor
from app.core.security import create_token, hash_password, verify_password
from app.core.utils import now_utc
from app.models import Branch, Role, StaffUser, Tenant
from app.services.tenant_setup import provision

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginIn(BaseModel):
    email: str
    password: str
    tenant_slug: str | None = None


class SignupIn(BaseModel):
    restaurant: str = Field(min_length=2, max_length=160)
    branch_name: str = Field(min_length=2, max_length=160)
    branch_code: str = Field(min_length=2, max_length=6)
    owner_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=6, max_length=100)
    pin: str | None = Field(default=None, pattern=r"^\d{4,6}$")
    phone: str | None = None
    address: str | None = None


def me_payload(db: Session, actor: Actor) -> dict:
    tenant = db.get(Tenant, actor.tenant_id)
    b = actor.branch
    return {
        "user": {"id": actor.user.id, "name": actor.user.full_name, "email": actor.user.email, "phone": actor.user.phone,
                 "has_pin": bool(actor.user.pin_hash)},
        "role": {"id": actor.role.id, "key": actor.role.key, "name": actor.role.name, "home": actor.role.home_view},
        "permissions": sorted(actor.perms),
        "tenant": {"id": tenant.id, "name": tenant.name, "slug": tenant.slug, "bin_no": tenant.bin_no, "plan": tenant.plan},
        "branch": {"id": b.id, "code": b.code, "name": b.name, "address": b.address, "phone": b.phone,
                   "vat_rate_bp": b.vat_rate_bp, "service_charge_bp": b.service_charge_bp,
                   "outlet_category": b.outlet_category, "menu_version": b.menu_version,
                   "payment_methods": b.payment_methods.split(","), "receipt_footer": b.receipt_footer,
                   "task_ack_seconds": b.task_ack_seconds},
    }


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    q = select(StaffUser).where(StaffUser.email == body.email.strip().lower(), StaffUser.is_active.is_(True))
    if body.tenant_slug:
        q = q.join(Tenant, Tenant.id == StaffUser.tenant_id).where(Tenant.slug == body.tenant_slug)
    users = db.scalars(q).all()
    user = next((u for u in users if verify_password(body.password, u.password_hash)), None)
    if not user:
        raise ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect")
    user.last_login_at = now_utc()
    db.commit()
    token = create_token(str(user.id), "staff", {"tid": str(user.tenant_id)})
    role = db.get(Role, user.role_id)
    branch = db.get(Branch, user.branch_id) if user.branch_id else db.scalars(
        select(Branch).where(Branch.tenant_id == user.tenant_id)).first()
    from app.core.deps import load_perms
    actor = Actor(user=user, role=role, branch=branch, perms=load_perms(db, role.id))
    return {"token": token, "me": me_payload(db, actor)}


@router.post("/signup")
def signup(body: SignupIn, db: Session = Depends(get_db)):
    tenant, branch, owner, _ = provision(
        db, restaurant=body.restaurant, branch_name=body.branch_name, branch_code=body.branch_code,
        owner_name=body.owner_name, owner_email=body.email, owner_password=body.password, owner_pin=body.pin,
        phone=body.phone, address=body.address)
    audit(db, tenant.id, owner, "tenant.provision", f"Restaurant {tenant.name} created", "tenant", tenant.id)
    db.commit()
    return login(LoginIn(email=body.email, password=body.password, tenant_slug=tenant.slug), db)


@router.get("/me")
def me(actor: Actor = Depends(current_actor), db: Session = Depends(get_db)):
    return me_payload(db, actor)


class PasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=6)
    new_pin: str | None = Field(default=None, pattern=r"^\d{4,6}$")


@router.post("/change-password")
def change_password(body: PasswordIn, actor: Actor = Depends(current_actor), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, actor.user.password_hash):
        raise ApiError(400, "INVALID_CREDENTIALS", "Current password is incorrect")
    actor.user.password_hash = hash_password(body.new_password)
    if body.new_pin:
        actor.user.pin_hash = hash_password(body.new_pin)
    audit(db, actor.tenant_id, actor.user, "staff.password_change", "Changed own password", "staff_user", actor.user.id)
    db.commit()
    return {"ok": True}
