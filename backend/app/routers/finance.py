"""Finance & VAT: expenses with four-eyes approval, simple outlet P&L, VAT sales register, CSV journal."""
import csv
import io
from datetime import date, timedelta

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.deps import Actor, ApiError, audit, get_owned, require
from app.core.utils import business_day, day_bounds, taka
from app.models import Expense, ExpenseCategory, Invoice, Payment, StaffUser

router = APIRouter(prefix="/finance", tags=["finance"])
APPROVAL_LIMIT = 1_000_000  # ৳10,000


def month_range(month: str | None) -> tuple[date, date]:
    d = date.fromisoformat((month or business_day().strftime("%Y-%m")) + "-01")
    nxt = (d.replace(day=28) + timedelta(days=4)).replace(day=1)
    return d, nxt


@router.get("/expense-categories")
def categories(actor: Actor = Depends(require("finance.expense")), db: Session = Depends(get_db)):
    return [{"id": c.id, "name": c.name} for c in db.scalars(select(ExpenseCategory).where(
        ExpenseCategory.tenant_id == actor.tenant_id).order_by(ExpenseCategory.name)).all()]


@router.get("/expenses")
def expenses(month: str | None = None, actor: Actor = Depends(require("finance.view")), db: Session = Depends(get_db)):
    s, e = month_range(month)
    names = {u.id: u.full_name for u in db.scalars(select(StaffUser).where(StaffUser.tenant_id == actor.tenant_id)).all()}
    rows = db.execute(select(Expense, ExpenseCategory.name).join(ExpenseCategory, ExpenseCategory.id == Expense.category_id)
                      .where(Expense.tenant_id == actor.tenant_id, Expense.branch_id == actor.branch_id,
                             Expense.expense_date >= s, Expense.expense_date < e)
                      .order_by(Expense.expense_date.desc(), Expense.created_at.desc())).all()
    return [{"id": x.id, "category": cname, "description": x.description, "amount_paisa": x.amount_paisa,
             "paid_from": x.paid_from, "expense_date": x.expense_date.isoformat(), "status": x.status,
             "submitted_by": names.get(x.submitted_by), "submitted_by_id": x.submitted_by,
             "approved_by": names.get(x.approved_by)} for x, cname in rows]


class ExpenseIn(BaseModel):
    category_id: str
    description: str = Field(min_length=2, max_length=200)
    amount_paisa: int = Field(gt=0)
    paid_from: str = "Cash"
    expense_date: date | None = None


@router.post("/expenses")
def add_expense(body: ExpenseIn, actor: Actor = Depends(require("finance.expense")), db: Session = Depends(get_db)):
    cat = get_owned(db, ExpenseCategory, body.category_id, actor.tenant_id, "Category")
    status = "APPROVED" if body.amount_paisa <= APPROVAL_LIMIT else "SUBMITTED"
    x = Expense(tenant_id=actor.tenant_id, branch_id=actor.branch_id, category_id=cat.id, description=body.description,
                amount_paisa=body.amount_paisa, paid_from=body.paid_from, expense_date=body.expense_date or business_day(),
                status=status, submitted_by=actor.user.id, approved_by=actor.user.id if status == "APPROVED" else None)
    db.add(x)
    audit(db, actor.tenant_id, actor.user, "finance.expense", f"{cat.name}: {body.description} {taka(body.amount_paisa)} ({status.lower()})",
          "expense", x.id)
    db.commit()
    return {"id": x.id, "status": status}


class DecisionIn(BaseModel):
    approve: bool = True


@router.post("/expenses/{expense_id}/decide")
def decide(expense_id: str, body: DecisionIn, actor: Actor = Depends(require("finance.approve")), db: Session = Depends(get_db)):
    x = get_owned(db, Expense, expense_id, actor.tenant_id, "Expense")
    if x.status != "SUBMITTED":
        raise ApiError(409, "VALIDATION_FAILED", "This expense is already decided")
    if x.submitted_by == actor.user.id:
        raise ApiError(403, "FOUR_EYES", "Someone other than the submitter must approve this expense")
    x.status, x.approved_by = ("APPROVED" if body.approve else "REJECTED"), actor.user.id
    audit(db, actor.tenant_id, actor.user, "finance.expense.decide", f"{x.description} {taka(x.amount_paisa)} {x.status.lower()}",
          "expense", x.id)
    db.commit()
    return {"ok": True}


def sales_between(db: Session, actor: Actor, s, e) -> dict:
    r = db.execute(select(func.count(), func.coalesce(func.sum(Invoice.subtotal_paisa), 0), func.coalesce(func.sum(Invoice.discount_paisa), 0),
                          func.coalesce(func.sum(Invoice.vat_paisa), 0), func.coalesce(func.sum(Invoice.service_charge_paisa), 0),
                          func.coalesce(func.sum(Invoice.total_paisa), 0), func.coalesce(func.sum(Invoice.cogs_paisa), 0))
                   .where(Invoice.tenant_id == actor.tenant_id, Invoice.branch_id == actor.branch_id, Invoice.status == "FINALIZED",
                          Invoice.finalized_at >= s, Invoice.finalized_at < e)).one()
    n, sub, disc, vat, sc, tot, cogs = (int(x) for x in r)
    return {"invoices": n, "gross_paisa": sub, "discount_paisa": disc, "net_paisa": sub - disc, "vat_paisa": vat,
            "service_charge_paisa": sc, "collected_paisa": tot, "cogs_paisa": cogs}


@router.get("/pl")
def profit_loss(month: str | None = None, actor: Actor = Depends(require("finance.view")), db: Session = Depends(get_db)):
    s, e = month_range(month)
    us, _ = day_bounds(s)
    ue, _ = day_bounds(e)
    sales = sales_between(db, actor, us, ue)
    exp_rows = db.execute(select(ExpenseCategory.name, func.sum(Expense.amount_paisa))
                          .join(ExpenseCategory, ExpenseCategory.id == Expense.category_id)
                          .where(Expense.tenant_id == actor.tenant_id, Expense.branch_id == actor.branch_id, Expense.status == "APPROVED",
                                 Expense.expense_date >= s, Expense.expense_date < e)
                          .group_by(ExpenseCategory.name).order_by(func.sum(Expense.amount_paisa).desc())).all()
    by_head = [{"head": h, "amount_paisa": int(a)} for h, a in exp_rows]
    total_exp = sum(x["amount_paisa"] for x in by_head)
    net, cogs = sales["net_paisa"] + sales["service_charge_paisa"], sales["cogs_paisa"]
    gross = net - cogs
    today = business_day()
    ts, te = day_bounds(today)
    day = sales_between(db, actor, ts, te)
    days_in = (e - s).days
    elapsed = min(days_in, max(1, (min(today, e - timedelta(days=1)) - s).days + 1))
    return {"month": s.strftime("%Y-%m"), "sales": sales, "revenue_paisa": net, "cogs_paisa": cogs, "gross_profit_paisa": gross,
            "food_cost_pct": round(100 * cogs / net, 1) if net else 0, "expenses": by_head, "total_expenses_paisa": total_exp,
            "operating_result_paisa": gross - total_exp,
            "daily_flash": {"net_paisa": day["net_paisa"] + day["service_charge_paisa"], "cogs_paisa": day["cogs_paisa"],
                            "fixed_accrued_paisa": total_exp // elapsed if elapsed else 0,
                            "result_paisa": day["net_paisa"] + day["service_charge_paisa"] - day["cogs_paisa"] - (total_exp // elapsed if elapsed else 0)}}


@router.get("/vat-register")
def vat_register(day: str | None = None, actor: Actor = Depends(require("finance.view")), db: Session = Depends(get_db)):
    d = date.fromisoformat(day) if day else business_day()
    s, e = day_bounds(d)
    rows = db.scalars(select(Invoice).where(Invoice.tenant_id == actor.tenant_id, Invoice.branch_id == actor.branch_id,
                                            Invoice.finalized_at >= s, Invoice.finalized_at < e).order_by(Invoice.serial)).all()
    return {"date": d.isoformat(),
            "rows": [{"id": i.id, "serial": i.serial, "time": i.finalized_at.isoformat(), "channel": i.channel,
                      "taxable_paisa": i.subtotal_paisa - i.discount_paisa + i.service_charge_paisa, "vat_paisa": i.vat_paisa,
                      "vat_rate_bp": i.vat_rate_bp, "sd_paisa": 0, "total_paisa": i.total_paisa, "hash": i.hash} for i in rows],
            "totals": {"taxable_paisa": sum(i.subtotal_paisa - i.discount_paisa + i.service_charge_paisa for i in rows),
                       "vat_paisa": sum(i.vat_paisa for i in rows), "total_paisa": sum(i.total_paisa for i in rows),
                       "count": len(rows)}}


@router.get("/export.csv")
def export_csv(month: str | None = None, actor: Actor = Depends(require("finance.view")), db: Session = Depends(get_db)):
    s, e = month_range(month)
    us, _ = day_bounds(s)
    ue, _ = day_bounds(e)
    invs = db.scalars(select(Invoice).where(Invoice.tenant_id == actor.tenant_id, Invoice.branch_id == actor.branch_id,
                                            Invoice.finalized_at >= us, Invoice.finalized_at < ue).order_by(Invoice.serial)).all()
    pays: dict = {}
    for p in db.scalars(select(Payment).where(Payment.invoice_id.in_([i.id for i in invs] or [None]))).all():
        pays.setdefault(p.invoice_id, []).append(f"{p.method}:{p.amount_paisa / 100:.2f}")
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["serial", "finalized_at_utc", "channel", "table", "subtotal_bdt", "discount_bdt", "service_charge_bdt",
                "vat_bdt", "rounding_bdt", "total_bdt", "payments", "hash", "prev_hash"])
    for i in invs:
        w.writerow([i.serial, i.finalized_at.isoformat(), i.channel, i.table_label or "", f"{i.subtotal_paisa / 100:.2f}",
                    f"{i.discount_paisa / 100:.2f}", f"{i.service_charge_paisa / 100:.2f}", f"{i.vat_paisa / 100:.2f}",
                    f"{i.rounding_paisa / 100:.2f}", f"{i.total_paisa / 100:.2f}", " ".join(pays.get(i.id, [])), i.hash, i.prev_hash])
    audit(db, actor.tenant_id, actor.user, "export.journal", f"Exported sales journal {s.strftime('%Y-%m')} ({len(invs)} invoices)")
    db.commit()
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f"attachment; filename=sales-journal-{s.strftime('%Y-%m')}.csv"})
