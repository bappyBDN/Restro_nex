"""খবর নিন — Business Insights API (RestroNex AI Copilot). Read-only, tenant-scoped, permission-checked."""
import logging
import re
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.ai import providers, quota, speech
from app.ai.agent import answer, speakable
from app.ai.context import FINANCIAL, USE, authorized_branches, bind_context, build_context
from app.ai.mcp_server import mcp_client
from app.ai.tools import REGISTRY
from app.core.config import settings
from app.core.db import get_db
from app.core.deps import Actor, ApiError, require, require_any
from app.models import AIConversation, AIMessage, AIToolCall, AIUsage

log = logging.getLogger("restonex.ai.api")
router = APIRouter(prefix="/insights", tags=["insights"])

ALLOWED_AUDIO = {"audio/webm", "audio/ogg", "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac"}
_RID = re.compile(r"^[A-Za-z0-9_-]{8,64}$")

SUGGESTIONS = [  # (Bangla, English, tool needed)
    ("আজকে মোট কত টাকার বিক্রি হয়েছে?", "How much did we sell today?", "get_net_sales"),
    ("আজকের মোট অর্ডার কত?", "How many orders today?", "get_order_summary"),
    ("আজকে আমার লাভ কত?", "What is my profit today?", "get_net_profit"),
    ("আজকের মোট খরচ কত?", "What are today's expenses?", "get_total_expenses"),
    ("কোন খাবার সবচেয়ে বেশি বিক্রি হয়েছে?", "Which dish sold the most?", "get_top_selling_items"),
    ("কোন কাঁচামাল শেষ হয়ে যাচ্ছে?", "Which ingredients are running low?", "get_low_stock_items"),
    ("গতকালের তুলনায় আজকের বিক্রি কেমন?", "How are sales today compared with yesterday?", "compare_periods"),
    ("এখন কয়টি টেবিল খালি আছে?", "How many tables are free right now?", "get_table_status"),
    ("এই মাসে কোন খাতে সবচেয়ে বেশি খরচ হয়েছে?", "Where did we spend the most this month?", "get_expense_breakdown"),
    ("আজ কোন সময়ে সবচেয়ে বেশি বিক্রি হয়েছে?", "What was the busiest hour today?", "get_hourly_sales"),
]


def _rid(value: str | None) -> str:
    return value if value and _RID.match(value) else uuid.uuid4().hex


def _ctx(db: Session, actor: Actor, branch: str | None, lang: str, request_id: str | None = None):
    return build_context(db, actor, request_id=_rid(request_id), session_id=str(actor.user.id)[:8], requested_branch=branch,
                         language=lang)


# ---------------------------------------------------------------- status & KPIs

@router.get("/status")
def status(branch: str | None = None, actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    ctx = _ctx(db, actor, branch, "bn")
    h = providers.health()
    tools = [t for t in REGISTRY.values() if ctx.can(t.tier)]
    names = {t.name for t in tools}
    return {
        "restaurant": ctx.restaurant_name,
        "branches": [{"id": str(b.id), "name": b.name} for b in authorized_branches(db, actor)],
        "branch_scope": [str(b) for b in ctx.branch_ids],
        "permissions": {"financial": ctx.can(FINANCIAL)},
        "ai": {"enabled": settings.AI_ENABLED, "reasoning": providers.chat_available(),
               "providers": {k: {"configured": v["configured"], "model": v.get("model"), "healthy": v.get("usable_keys", 0) > 0 and not v.get("cooling_down_s")}
                             for k, v in h.items() if k in ("deepseek", "groq")},
               "speech_to_text": h["stt"]["configured"], "text_to_speech": speech.configured()},
        "usage": quota.usage_snapshot(db, ctx),
        "limits": {"max_audio_seconds": settings.AI_MAX_AUDIO_SECONDS, "max_audio_bytes": settings.AI_MAX_AUDIO_BYTES},
        "suggestions": [{"bn": bn, "en": en} for bn, en, t in SUGGESTIONS if t in names],
        "tools": len(tools),
    }


@router.get("/kpis")
async def kpis(branch: str | None = None, lang: str = Query("bn", pattern="^(bn|en)$"), actor: Actor = Depends(require(USE)),
               db: Session = Depends(get_db)):
    """Today's headline numbers, straight from the tools (no LLM, no quota)."""
    ctx = _ctx(db, actor, branch, lang)
    wanted = [("get_order_summary", "orders"), ("get_net_sales", "net_sales"), ("get_total_expenses", "expenses"), ("get_net_profit", "net_profit")]
    out = {}
    async with mcp_client(ctx) as client:
        for tool, key in wanted:
            if not ctx.can(REGISTRY[tool].tier):
                out[key] = {"status": "denied"}
                continue
            env = await client.call(tool, {"period": "today"})
            d = env.get("data") or {}
            val = {"orders": d.get("orders"), "net_sales": d.get("net_sales_paisa"), "expenses": d.get("expenses_paisa"),
                   "net_profit": d.get("net_profit_paisa")}[key]
            out[key] = {"status": env["status"], "value": val, "unit": "count" if key == "orders" else "paisa",
                        "notes": env.get("notes"), "retrieved_at": env.get("retrieved_at")}
    return {"period": "today", "kpis": out, "retrieved_at": datetime.now(timezone.utc).isoformat()}


# ---------------------------------------------------------------- ask

class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    conversation_id: str | None = None
    branch: str | None = None
    language: str = Field("bn", pattern="^(bn|en)$")
    request_id: str | None = Field(None, max_length=64)
    source: str = Field("text", pattern="^(text|voice|suggestion)$")


def _conversation(db: Session, actor: Actor, conv_id: str | None) -> AIConversation | None:
    if not conv_id:
        return None
    try:
        cid = uuid.UUID(conv_id)
    except ValueError:
        raise ApiError(404, "NOT_FOUND", "Conversation not found")
    c = db.get(AIConversation, cid)
    # strict isolation: only the owner of the conversation, within the same tenant
    if c is None or c.tenant_id != actor.tenant_id or c.user_id != actor.user.id or c.deleted_at is not None:
        raise ApiError(404, "NOT_FOUND", "Conversation not found")
    return c


@router.post("/ask")
async def ask(body: AskIn, actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    conv = _conversation(db, actor, body.conversation_id)
    branch = body.branch if body.branch is not None else (str(conv.branch_id) if conv and conv.branch_id else None)
    ctx = _ctx(db, actor, branch, body.language, body.request_id)
    quota.entitlement(db, ctx)
    question = re.sub(r"\s+", " ", body.question).strip()
    with quota.concurrency(ctx):
        usage = quota.reserve(db, ctx, "chat", count_request=True)
        conv_context = (conv.context if conv else None) or None
        # a branch switch invalidates follow-up context
        if conv and conv_context and conv_context.get("branch") not in (None, ",".join(map(str, ctx.branch_ids))):
            conv_context = None
        try:
            with bind_context(ctx):
                res = await answer(ctx, question, conv_context)
        except Exception as e:  # noqa: BLE001
            log.exception("AI ask failed")
            quota.release(db, usage, f"internal:{type(e).__name__}", counted=True)
            raise ApiError(500, "AI_FAILED", "বর্তমানে ডেটাবেজ থেকে তথ্য সংগ্রহ করা যাচ্ছে না। অনুগ্রহ করে আবার চেষ্টা করুন।")
        if res.status in ("error", "unavailable"):
            quota.release(db, usage, res.status, counted=True, cost_micro_usd=res.cost_micro_usd)
        else:
            quota.complete(db, usage, provider=res.provider or "none", model=res.model or ("deterministic" if res.path == "direct" else None),
                           input_tokens=res.input_tokens, output_tokens=res.output_tokens, tool_calls=len(res.envelopes),
                           cost_micro_usd=res.cost_micro_usd, detail=res.path)

    if conv is None:
        conv = AIConversation(tenant_id=ctx.tenant_id, user_id=ctx.user_id, branch_id=ctx.branch_ids[0] if len(ctx.branch_ids) == 1 else None,
                              title=question[:110], language=body.language)
        db.add(conv)
        db.flush()
    if res.context:
        conv.context = {**res.context, "branch": ",".join(map(str, ctx.branch_ids))}
    conv.updated_at = datetime.now(timezone.utc)
    db.add(AIMessage(tenant_id=ctx.tenant_id, conversation_id=conv.id, user_id=ctx.user_id, role="user", text=question,
                     payload={"source": body.source, "request_id": ctx.request_id}))
    periods = [e["period"] for e in res.envelopes if e.get("period")]
    payload = {
        "request_id": ctx.request_id, "language": body.language, "status": res.status, "verified": res.verified, "path": res.path,
        "metrics": [e.get("metric") for e in res.envelopes], "tools": [e.get("tool") for e in res.envelopes],
        "values": [{"tool": e.get("tool"), "status": e.get("status"), "data": e.get("data")} for e in res.envelopes],
        "definitions": [d for d in {e.get("definition") for e in res.envelopes} if d],
        "date_range": periods[0] if periods else None, "periods": periods,
        "branch_scope": ctx.scope_label, "record_count": sum(e.get("record_count") or 0 for e in res.envelopes),
        "completeness": {"verified": "complete", "partial": "partial", "empty": "empty"}.get(res.status, res.status),
        "notes": [n for e in res.envelopes for n in (e.get("notes") or [])],
        "retrieved_at": max((e.get("retrieved_at") or "" for e in res.envelopes), default=None) or None,
        "cards": res.cards, "table": res.table, "chart": res.chart, "provider": res.provider, "model": res.model,
        "validation": res.validation,
    }
    msg = AIMessage(tenant_id=ctx.tenant_id, conversation_id=conv.id, user_id=ctx.user_id, role="assistant", text=res.text, payload=payload)
    db.add(msg)
    db.commit()
    return {"conversation_id": str(conv.id), "message_id": str(msg.id), "question": question, "answer": res.text, **payload,
            "speech_available": bool(speech.configured()), "speech_text": speakable(res.text, body.language)}


# ---------------------------------------------------------------- voice

@router.post("/transcribe")
async def transcribe(audio: UploadFile = File(...), language: str = Form("bn"), duration_ms: int = Form(0),
                     request_id: str | None = Form(None), actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    ctx = _ctx(db, actor, None, language if language in ("bn", "en") else "bn", request_id)
    quota.entitlement(db, ctx)
    ctype = (audio.content_type or "").split(";")[0].strip().lower()
    if ctype not in ALLOWED_AUDIO:
        raise ApiError(415, "UNSUPPORTED_AUDIO", "Unsupported audio format")
    if duration_ms and duration_ms > settings.AI_MAX_AUDIO_SECONDS * 1000 + 1500:
        raise ApiError(413, "AUDIO_TOO_LONG", f"Recordings can be at most {settings.AI_MAX_AUDIO_SECONDS} seconds")
    data = await audio.read(settings.AI_MAX_AUDIO_BYTES + 1)
    if len(data) > settings.AI_MAX_AUDIO_BYTES:
        raise ApiError(413, "AUDIO_TOO_LARGE", "Recording is too large")
    if len(data) < 1200:
        raise ApiError(400, "AUDIO_EMPTY", "কোনো কথা শোনা যায়নি। আবার চেষ্টা করুন। / No speech was captured.")
    with quota.concurrency(ctx):
        usage = quota.reserve(db, ctx, "stt", count_request=False)
        try:
            # language=None lets Whisper handle mixed Bangla-English; the hint keeps restaurant terms accurate
            t = await providers.transcribe(data, f"question.{ctype.split('/')[-1]}", ctype, language=None)
        except providers.ProviderUnavailable as e:
            quota.release(db, usage, e.reason, counted=False)
            raise ApiError(503, "STT_UNAVAILABLE", "ভয়েস বোঝার সেবা এখন পাওয়া যাচ্ছে না। লিখে প্রশ্ন করুন। / Voice transcription is unavailable; please type your question.")
        if t.duration_ms > settings.AI_MAX_AUDIO_SECONDS * 1000 + 1500:
            quota.complete(db, usage, provider="groq", model=t.model, audio_ms=t.duration_ms, cost_micro_usd=t.est_cost_micro_usd, detail="too_long")
            raise ApiError(413, "AUDIO_TOO_LONG", f"Recordings can be at most {settings.AI_MAX_AUDIO_SECONDS} seconds")
        quota.complete(db, usage, provider="groq", model=t.model, audio_ms=t.duration_ms, cost_micro_usd=t.est_cost_micro_usd)
    # raw audio is never stored
    return {"text": t.text, "language": t.language, "duration_ms": t.duration_ms}


class SpeakIn(BaseModel):
    message_id: str
    rate: float = Field(1.0, ge=0.6, le=1.6)


@router.post("/speak")
async def speak(body: SpeakIn, actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    """Speak a stored, verified assistant answer (never arbitrary text)."""
    try:
        mid = uuid.UUID(body.message_id)
    except ValueError:
        raise ApiError(404, "NOT_FOUND", "Answer not found")
    m = db.get(AIMessage, mid)
    if m is None or m.tenant_id != actor.tenant_id or m.user_id != actor.user.id or m.role != "assistant":
        raise ApiError(404, "NOT_FOUND", "Answer not found")
    lang = (m.payload or {}).get("language", "bn")
    ctx = _ctx(db, actor, None, lang)
    quota.entitlement(db, ctx)
    spoken = speakable(m.text, lang)[:1500]
    with quota.concurrency(ctx):
        usage = quota.reserve(db, ctx, "tts", count_request=False)
        try:
            audio, ctype, engine = await speech.synthesize(spoken, lang, body.rate)
        except speech.TTSUnavailable as e:
            quota.release(db, usage, str(e)[:200], counted=False)
            raise ApiError(503, "TTS_UNAVAILABLE", "ভয়েস উত্তর এখন পাওয়া যাচ্ছে না; লেখা উত্তরটি সঠিক আছে। / Voice output is unavailable; the text answer is still valid.")
        # Azure neural TTS ≈ $16 per 1M characters; HF inference is billed by your HF plan
        quota.complete(db, usage, provider=engine.split(":")[0], model=engine, tts_chars=len(spoken),
                       cost_micro_usd=len(spoken) * 16 if engine.startswith("azure") else 0)
    return Response(content=audio, media_type=ctype, headers={"Cache-Control": "private, max-age=3600", "X-TTS-Engine": engine})


# ---------------------------------------------------------------- conversation history (own conversations only)

@router.get("/conversations")
def conversations(actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    _purge_expired(db, actor)
    rows = db.scalars(select(AIConversation).where(AIConversation.tenant_id == actor.tenant_id, AIConversation.user_id == actor.user.id,
                                                   AIConversation.deleted_at.is_(None))
                      .order_by(AIConversation.updated_at.desc()).limit(50)).all()
    return [{"id": str(c.id), "title": c.title, "language": c.language, "updated_at": c.updated_at.isoformat()} for c in rows]


@router.get("/conversations/{conv_id}")
def conversation(conv_id: str, actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    c = _conversation(db, actor, conv_id)
    msgs = db.scalars(select(AIMessage).where(AIMessage.conversation_id == c.id, AIMessage.tenant_id == actor.tenant_id)
                      .order_by(AIMessage.created_at)).all()
    return {"id": str(c.id), "title": c.title, "language": c.language,
            "messages": [{"id": str(m.id), "role": m.role, "text": m.text, "created_at": m.created_at.isoformat(),
                          # historical answers are snapshots, never live data
                          "payload": {**(m.payload or {}), "historical": True} if m.role == "assistant" else None} for m in msgs]}


@router.delete("/conversations/{conv_id}")
def delete_conversation(conv_id: str, actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    c = _conversation(db, actor, conv_id)
    db.execute(delete(AIMessage).where(AIMessage.conversation_id == c.id, AIMessage.tenant_id == actor.tenant_id))
    db.delete(c)
    db.commit()
    return {"deleted": True}


@router.delete("/conversations")
def delete_all(actor: Actor = Depends(require(USE)), db: Session = Depends(get_db)):
    ids = select(AIConversation.id).where(AIConversation.tenant_id == actor.tenant_id, AIConversation.user_id == actor.user.id)
    db.execute(delete(AIMessage).where(AIMessage.conversation_id.in_(ids), AIMessage.tenant_id == actor.tenant_id))
    n = db.execute(delete(AIConversation).where(AIConversation.tenant_id == actor.tenant_id, AIConversation.user_id == actor.user.id)).rowcount
    db.commit()
    return {"deleted": n}


def _purge_expired(db: Session, actor: Actor) -> None:
    cutoff = datetime.now(timezone.utc) - timedelta(days=settings.AI_HISTORY_RETENTION_DAYS)
    old = select(AIConversation.id).where(AIConversation.tenant_id == actor.tenant_id, AIConversation.updated_at < cutoff)
    db.execute(delete(AIMessage).where(AIMessage.conversation_id.in_(old)))
    db.execute(delete(AIConversation).where(AIConversation.tenant_id == actor.tenant_id, AIConversation.updated_at < cutoff))
    db.commit()


# ---------------------------------------------------------------- admin monitoring (own tenant only)

@router.get("/admin/usage")
def admin_usage(days: int = Query(30, ge=1, le=90), actor: Actor = Depends(require_any("settings.manage", "audit.view")),
                db: Session = Depends(get_db)):
    since = datetime.now(timezone.utc) - timedelta(days=days)
    t = actor.tenant_id
    by_kind = db.execute(select(AIUsage.kind, AIUsage.status, func.count(), func.sum(AIUsage.input_tokens), func.sum(AIUsage.output_tokens),
                                func.sum(AIUsage.audio_ms), func.sum(AIUsage.tts_chars), func.sum(AIUsage.est_cost_micro_usd))
                         .where(AIUsage.tenant_id == t, AIUsage.created_at >= since).group_by(AIUsage.kind, AIUsage.status)).all()
    by_provider = db.execute(select(AIUsage.provider, AIUsage.model, func.count()).where(AIUsage.tenant_id == t, AIUsage.created_at >= since)
                             .group_by(AIUsage.provider, AIUsage.model)).all()
    tools = db.execute(select(AIToolCall.tool, AIToolCall.status, func.count(), func.avg(AIToolCall.duration_ms))
                       .where(AIToolCall.tenant_id == t, AIToolCall.created_at >= since).group_by(AIToolCall.tool, AIToolCall.status)
                       .order_by(func.count().desc()).limit(60)).all()
    ctx = _ctx(db, actor, "all" if actor.role.key in ("owner", "accountant") else None, "bn") if actor.can(USE) else None
    return {
        "days": days,
        "usage": [{"kind": k, "status": s, "requests": n, "input_tokens": int(i or 0), "output_tokens": int(o or 0),
                   "audio_seconds": round((a or 0) / 1000, 1), "tts_chars": int(c or 0), "est_cost_usd": round((cost or 0) / 1_000_000, 4)}
                  for k, s, n, i, o, a, c, cost in by_kind],
        "providers": [{"provider": p, "model": m, "requests": n} for p, m, n in by_provider],
        "tools": [{"tool": tl, "status": s, "calls": n, "avg_ms": int(ms or 0)} for tl, s, n, ms in tools],
        "denied_or_invalid": sum(n for _, s, n, _ in tools if s in ("denied", "invalid")),
        "quota": quota.usage_snapshot(db, ctx) if ctx else None,
        "provider_health": {k: {kk: vv for kk, vv in v.items() if kk != "last_error"} | {"last_error": v.get("last_error")}
                            for k, v in providers.health().items()},
    }
