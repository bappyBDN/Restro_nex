"""AI usage governance tied to the existing subscription (tenants.plan / tenants.status).

* Entitlement: tenant must be ACTIVE; limits come from AI_PLAN_LIMITS per plan.
* Atomic reservation: one ledger row per request_id (UNIQUE → retries are never charged twice), then
  `UPDATE ai_quota_counters SET used = used + 1 WHERE used < limit` for the day and the month. Concurrent requests
  cannot overshoot because Postgres serialises the row update.
* Reconciliation: completed requests record tokens/audio/cost; failures caused by us (database/provider outage)
  release the reserved quota.
* Fair use: per-tenant in-flight cap (AI_MAX_CONCURRENT_PER_TENANT) and a monthly provider-cost budget.
"""
import threading
from contextlib import contextmanager
from datetime import datetime, timezone

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.deps import ApiError
from app.core.utils import BDT
from app.models import AIUsage, Tenant

from .context import AISecurityContext

_inflight: dict = {}
_lock = threading.Lock()

QUOTA_MSG = ("আজকের/এই মাসের AI প্রশ্নের সীমা শেষ হয়েছে। রিপোর্ট ও ড্যাশবোর্ড আগের মতোই ব্যবহার করতে পারবেন।",
             "Your AI question limit for today/this month is used up. Reports and dashboards remain fully available.")


def _keys(now: datetime | None = None) -> tuple[str, str]:
    local = (now or datetime.now(timezone.utc)).astimezone(BDT)
    return f"d:{local.date().isoformat()}", f"m:{local.strftime('%Y-%m')}"


def entitlement(db: Session, ctx: AISecurityContext) -> None:
    if not settings.AI_ENABLED:
        raise ApiError(503, "AI_DISABLED", "AI Copilot is turned off on this server.")
    t = db.get(Tenant, ctx.tenant_id)
    if t is None or t.status != "ACTIVE":
        raise ApiError(402, "SUBSCRIPTION_INACTIVE", "Your RestroNex subscription is not active, so AI Copilot is unavailable.")


def usage_snapshot(db: Session, ctx: AISecurityContext) -> dict:
    dk, mk = _keys()
    day_lim, mon_lim = settings.plan_limits(ctx.plan)
    got = {r.period_key: r for r in db.execute(text(
        "SELECT period_key, used, cost_micro_usd FROM ai_quota_counters WHERE tenant_id = :t AND period_key IN (:d, :m)"),
        {"t": ctx.tenant_id, "d": dk, "m": mk})}
    return {"plan": ctx.plan, "day_used": got[dk].used if dk in got else 0, "day_limit": day_lim,
            "month_used": got[mk].used if mk in got else 0, "month_limit": mon_lim,
            "month_cost_usd": round((got[mk].cost_micro_usd if mk in got else 0) / 1_000_000, 4),
            "month_budget_usd": settings.AI_MONTHLY_BUDGET_USD}


@contextmanager
def concurrency(ctx: AISecurityContext):
    with _lock:
        n = _inflight.get(ctx.tenant_id, 0)
        if n >= settings.AI_MAX_CONCURRENT_PER_TENANT:
            raise ApiError(429, "AI_BUSY", "অনুগ্রহ করে আগের প্রশ্নের উত্তর শেষ হওয়া পর্যন্ত অপেক্ষা করুন। / Please wait for the previous answer to finish.")
        _inflight[ctx.tenant_id] = n + 1
    try:
        yield
    finally:
        with _lock:
            _inflight[ctx.tenant_id] = max(0, _inflight.get(ctx.tenant_id, 1) - 1)


def reserve(db: Session, ctx: AISecurityContext, kind: str, *, count_request: bool) -> AIUsage:
    """Create the ledger row and atomically reserve quota. Raises ApiError on duplicate / exhausted quota / budget."""
    dk, mk = _keys()
    day_lim, mon_lim = settings.plan_limits(ctx.plan)
    row = db.execute(text("""
        INSERT INTO ai_usage_ledger (id, tenant_id, user_id, request_id, kind, status, input_tokens, output_tokens, audio_ms,
                                     tts_chars, tool_calls, est_cost_micro_usd, created_at, updated_at)
        VALUES (gen_random_uuid(), :t, :u, :r, :k, 'reserved', 0, 0, 0, 0, 0, 0, now(), now())
        ON CONFLICT (request_id) DO NOTHING RETURNING id"""),
        {"t": ctx.tenant_id, "u": ctx.user_id, "r": f"{kind}:{ctx.request_id}", "k": kind}).first()
    if row is None:
        db.rollback()
        raise ApiError(409, "DUPLICATE_REQUEST", "This request was already processed.")
    for key in (dk, mk):
        db.execute(text("INSERT INTO ai_quota_counters (tenant_id, period_key, used, cost_micro_usd) VALUES (:t, :k, 0, 0) "
                        "ON CONFLICT DO NOTHING"), {"t": ctx.tenant_id, "k": key})
    budget = int(settings.AI_MONTHLY_BUDGET_USD * 1_000_000)
    over = db.execute(text("SELECT cost_micro_usd >= :b FROM ai_quota_counters WHERE tenant_id = :t AND period_key = :m"),
                      {"t": ctx.tenant_id, "m": mk, "b": budget}).scalar()
    if over:
        db.rollback()
        raise ApiError(429, "AI_BUDGET_EXHAUSTED", QUOTA_MSG[0] + " / " + QUOTA_MSG[1])
    if count_request:
        ok_d = db.execute(text("UPDATE ai_quota_counters SET used = used + 1 WHERE tenant_id = :t AND period_key = :k AND used < :lim RETURNING used"),
                          {"t": ctx.tenant_id, "k": dk, "lim": day_lim}).first()
        ok_m = ok_d and db.execute(text("UPDATE ai_quota_counters SET used = used + 1 WHERE tenant_id = :t AND period_key = :k AND used < :lim RETURNING used"),
                                   {"t": ctx.tenant_id, "k": mk, "lim": mon_lim}).first()
        if not (ok_d and ok_m):
            db.rollback()
            raise ApiError(429, "AI_QUOTA_EXHAUSTED", QUOTA_MSG[0] + " / " + QUOTA_MSG[1])
    db.commit()
    return db.get(AIUsage, row.id)


def complete(db: Session, usage: AIUsage, *, provider=None, model=None, input_tokens=0, output_tokens=0, audio_ms=0, tts_chars=0,
             tool_calls=0, cost_micro_usd=0, detail=None) -> None:
    usage.status, usage.provider, usage.model = "completed", provider, (model or "")[:80] or None
    usage.input_tokens, usage.output_tokens, usage.audio_ms, usage.tts_chars = input_tokens, output_tokens, audio_ms, tts_chars
    usage.tool_calls, usage.est_cost_micro_usd, usage.detail = tool_calls, cost_micro_usd, (detail or "")[:200] or None
    if cost_micro_usd:
        _, mk = _keys(usage.created_at)
        db.execute(text("UPDATE ai_quota_counters SET cost_micro_usd = cost_micro_usd + :c WHERE tenant_id = :t AND period_key = :m"),
                   {"c": cost_micro_usd, "t": usage.tenant_id, "m": mk})
    db.commit()


def release(db: Session, usage: AIUsage, detail: str, *, counted: bool, cost_micro_usd: int = 0) -> None:
    """Failure not caused by the owner: give the request back (cost already spent with a provider is still recorded)."""
    usage.status, usage.detail, usage.est_cost_micro_usd = "released", detail[:200], cost_micro_usd
    dk, mk = _keys(usage.created_at)
    if counted:
        db.execute(text("UPDATE ai_quota_counters SET used = greatest(used - 1, 0) WHERE tenant_id = :t AND period_key IN (:d, :m)"),
                   {"t": usage.tenant_id, "d": dk, "m": mk})
    if cost_micro_usd:
        db.execute(text("UPDATE ai_quota_counters SET cost_micro_usd = cost_micro_usd + :c WHERE tenant_id = :t AND period_key = :m"),
                   {"c": cost_micro_usd, "t": usage.tenant_id, "m": mk})
    db.commit()
