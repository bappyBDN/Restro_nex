"""Provision a new restaurant tenant with sensible Bangladesh defaults (FR-001, FR-004 guided setup)."""
import re

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.rbac import DEFAULT_ROLES, PERMISSIONS
from app.core.security import hash_password
from app.models import (
    AutomationRule, Branch, ExpenseCategory, FloorArea, LoyaltyRule, LoyaltyTier, MenuCategory, MenuTag, Permission,
    Role, RolePermission, StaffUser, Station, Tenant,
)
from .mailer import DEFAULT_AUTOMATIONS

DEFAULT_STATIONS = [("HOT", "Hot kitchen", 8), ("GRILL", "Grill", 6), ("BEV", "Beverage", 8), ("DESSERT", "Dessert", 6)]
DEFAULT_CATEGORIES = [("Rice & Curry", "ভাত ও তরকারি"), ("Grill", "গ্রিল"), ("Drinks", "পানীয়"), ("Dessert", "ডেজার্ট")]
DEFAULT_TAGS = [("popular", "Popular", "#F0EEEA"), ("veg", "Vegetarian", "#F0EEEA"), ("spicy", "Spicy", "#F0EEEA"),
                ("new", "New", "#F0EEEA"), ("halal", "Halal", "#F0EEEA")]
DEFAULT_TIERS = [("Silver", 0, 100, "#64748B", "Earn 1 point per ৳100"),
                 ("Gold", 500, 125, "#D97706", "25% bonus points · birthday dessert"),
                 ("Platinum", 1500, 150, "#6D28D9", "50% bonus points · priority seating")]
DEFAULT_EXPENSES = ["Rent", "Salary", "Electricity", "Gas", "Internet", "Repairs", "Marketing", "Bazar", "Transport", "Other"]


def sync_permissions(db: Session) -> None:
    stmt = insert(Permission).values([{"key": k, "module": m, "description": d} for k, m, d in PERMISSIONS])
    db.execute(stmt.on_conflict_do_update(index_elements=["key"],
                                          set_={"module": stmt.excluded.module, "description": stmt.excluded.description}))


def slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s[:50] or "restaurant"


def provision(db: Session, *, restaurant: str, branch_name: str, branch_code: str, owner_name: str, owner_email: str,
              owner_password: str, owner_pin: str | None = None, phone: str | None = None,
              address: str | None = None) -> tuple[Tenant, Branch, StaffUser, dict[str, Role]]:
    sync_permissions(db)
    base = slugify(restaurant)
    slug, n = base, 1
    while db.scalar(select(Tenant.id).where(Tenant.slug == slug)):
        n += 1
        slug = f"{base}-{n}"
    tenant = Tenant(slug=slug, name=restaurant, legal_name=restaurant, phone=phone, email=owner_email)
    db.add(tenant)
    db.flush()
    branch = Branch(tenant_id=tenant.id, code=branch_code.upper()[:6], name=branch_name, address=address, phone=phone)
    db.add(branch)
    db.flush()

    roles: dict[str, Role] = {}
    for key, spec in DEFAULT_ROLES.items():
        r = Role(tenant_id=tenant.id, key=key, name=spec["name"], description=spec["desc"], home_view=spec["home"],
                 is_system=True)
        db.add(r)
        db.flush()
        for p in spec["perms"]:
            db.add(RolePermission(role_id=r.id, permission_key=p))
        roles[key] = r

    owner = StaffUser(tenant_id=tenant.id, full_name=owner_name, email=owner_email.lower(), phone=phone,
                      password_hash=hash_password(owner_password), pin_hash=hash_password(owner_pin) if owner_pin else None,
                      role_id=roles["owner"].id, branch_id=branch.id)
    db.add(owner)

    for i, (code, name, cap) in enumerate(DEFAULT_STATIONS):
        db.add(Station(tenant_id=tenant.id, branch_id=branch.id, code=code, name=name, capacity=cap, sort=i))
    for i, (en, bn) in enumerate(DEFAULT_CATEGORIES):
        db.add(MenuCategory(tenant_id=tenant.id, name_en=en, name_bn=bn, sort=i))
    for key, label, color in DEFAULT_TAGS:
        db.add(MenuTag(tenant_id=tenant.id, key=key, label=label, color=color))
    for i, (name, minp, mult, color, perks) in enumerate(DEFAULT_TIERS):
        db.add(LoyaltyTier(tenant_id=tenant.id, name=name, min_lifetime_points=minp, earn_multiplier_pct=mult,
                           color=color, perks=perks, sort=i))
    db.add(LoyaltyRule(tenant_id=tenant.id))
    for trig, (name, subject, body) in DEFAULT_AUTOMATIONS.items():
        db.add(AutomationRule(tenant_id=tenant.id, trigger=trig, name=name, subject=subject, body_html=body,
                              is_enabled=True))
    for name in DEFAULT_EXPENSES:
        db.add(ExpenseCategory(tenant_id=tenant.id, name=name))
    db.add(FloorArea(tenant_id=tenant.id, branch_id=branch.id, name="Main hall", sort=0))
    db.flush()
    return tenant, branch, owner, roles
