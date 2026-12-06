"""AI Provider Gateway: DeepSeek (primary reasoning) → Groq (fallback reasoning), Groq Whisper (speech-to-text).

Rules:
  * Provider health is tracked per credential: 3 consecutive failures open a 60 s circuit breaker.
  * HTTP 401/403 disables that credential (invalid key) and the next configured key of the same provider is tried.
  * HTTP 429 cools down the WHOLE provider for Retry-After seconds. Groq quotas are per organization, so we never
    rotate keys to get around a rate limit; we fail over to the other provider or degrade instead.
  * Retries are bounded (≤2 per provider) with exponential backoff + jitter, and every call has a timeout.
  * Keys live only in environment variables and are never logged or sent to the browser/LLM.
"""
import asyncio
import logging
import random
import threading
import time
from dataclasses import dataclass, field

import httpx

from app.core.config import settings

log = logging.getLogger("restonex.ai.providers")

# Estimated list prices, USD per 1M tokens (input, output) and per audio hour. Used only for budget estimates.
PRICES = {
    "deepseek-chat": (0.27, 1.10), "deepseek-reasoner": (0.55, 2.19),
    "llama-3.3-70b-versatile": (0.59, 0.79), "llama-3.1-8b-instant": (0.05, 0.08),
    "openai/gpt-oss-120b": (0.15, 0.75), "openai/gpt-oss-20b": (0.10, 0.50),
}
WHISPER_PER_HOUR = {"whisper-large-v3": 0.111, "whisper-large-v3-turbo": 0.04}


class ProviderUnavailable(Exception):
    """No configured provider could serve the request. Callers must degrade honestly, never invent an answer."""

    def __init__(self, reason: str, attempts: list[str] | None = None):
        super().__init__(reason)
        self.reason = reason
        self.attempts = attempts or []


@dataclass
class _KeyState:
    fails: int = 0
    open_until: float = 0.0
    disabled: bool = False


@dataclass
class _ProviderState:
    keys: list[_KeyState] = field(default_factory=list)
    cooldown_until: float = 0.0
    last_error: str | None = None
    ok_calls: int = 0
    failed_calls: int = 0
    rate_limited: int = 0


_LOCK = threading.Lock()
_STATE: dict[str, _ProviderState] = {}


def _provider_conf(name: str) -> dict | None:
    if name == "deepseek":
        keys = [settings.DEEPSEEK_API_KEY] if settings.DEEPSEEK_API_KEY.strip() else []
        return {"name": "deepseek", "base": settings.DEEPSEEK_BASE_URL.rstrip("/"), "model": settings.DEEPSEEK_MODEL, "keys": keys}
    if name == "groq":
        return {"name": "groq", "base": settings.GROQ_BASE_URL.rstrip("/"), "model": settings.GROQ_CHAT_MODEL, "keys": settings.groq_keys}
    return None


def _state(name: str, n_keys: int) -> _ProviderState:
    with _LOCK:
        st = _STATE.get(name)
        if st is None or len(st.keys) != n_keys:
            st = _STATE[name] = _ProviderState(keys=[_KeyState() for _ in range(n_keys)])
        return st


def chat_order() -> list[dict]:
    primary = settings.AI_PRIMARY_PROVIDER if settings.AI_PRIMARY_PROVIDER in ("deepseek", "groq") else "deepseek"
    order = [primary, "groq" if primary == "deepseek" else "deepseek"]
    return [c for c in (_provider_conf(n) for n in order) if c and c["keys"]]


def health() -> dict:
    now = time.monotonic()
    out = {}
    for name in ("deepseek", "groq"):
        conf = _provider_conf(name)
        st = _state(name, len(conf["keys"]))
        usable = [k for k in st.keys if not k.disabled and k.open_until <= now]
        out[name] = {"configured": bool(conf["keys"]), "model": conf["model"], "keys": len(conf["keys"]), "usable_keys": len(usable),
                     "cooling_down_s": max(0, int(st.cooldown_until - now)), "last_error": st.last_error,
                     "ok_calls": st.ok_calls, "failed_calls": st.failed_calls, "rate_limited": st.rate_limited}
    out["stt"] = {"configured": bool(settings.groq_keys), "model": settings.GROQ_STT_MODEL}
    return out


def chat_available() -> bool:
    return bool(chat_order())


@dataclass
class ChatResult:
    provider: str
    model: str
    message: dict
    input_tokens: int
    output_tokens: int
    est_cost_micro_usd: int
    attempts: list[str]


def _cost(model: str, i: int, o: int) -> int:
    pi, po = PRICES.get(model, (1.0, 2.0))
    return int(i * pi + o * po)  # (tokens × USD/1M) × 1e6 micro-USD / 1M


def _retry_after(resp: httpx.Response) -> float:
    try:
        return min(float(resp.headers.get("retry-after", "10")), 300.0)
    except ValueError:
        return 10.0


async def _post(client: httpx.AsyncClient, conf: dict, path: str, *, json=None, files=None, data=None) -> tuple[httpx.Response, str]:
    """POST with the next usable key of one provider. Returns (response, attempt-label) or raises ProviderUnavailable."""
    st = _state(conf["name"], len(conf["keys"]))
    now = time.monotonic()
    if st.cooldown_until > now:
        raise ProviderUnavailable(f"{conf['name']} rate-limited for {int(st.cooldown_until - now)}s")
    last = "no usable key"
    for idx, key in enumerate(conf["keys"]):
        ks = st.keys[idx]
        if ks.disabled or ks.open_until > time.monotonic():
            continue
        for attempt in range(2):
            label = f"{conf['name']}#{idx + 1}"
            try:
                resp = await client.post(f"{conf['base']}{path}", headers={"Authorization": f"Bearer {key}"}, json=json, files=files,
                                         data=data, timeout=settings.AI_REQUEST_TIMEOUT_S)
            except (httpx.TimeoutException, httpx.TransportError) as e:
                last = f"{label} {type(e).__name__}"
                ks.fails += 1
                if attempt == 0:
                    await asyncio.sleep(0.4 + random.random() * 0.4)
                    continue
                break
            if resp.status_code in (401, 403):
                ks.disabled = True  # invalid/revoked credential → disable it, try the next authorized key
                st.last_error = f"credential #{idx + 1} rejected ({resp.status_code})"
                log.warning("AI provider %s credential #%d rejected; disabled", conf["name"], idx + 1)
                last = f"{label} {resp.status_code}"
                break
            if resp.status_code == 429:
                wait = _retry_after(resp)
                with _LOCK:
                    st.cooldown_until = time.monotonic() + wait
                    st.rate_limited += 1
                    st.last_error = f"rate limited ({int(wait)}s)"
                log.info("AI provider %s rate limited for %.0fs", conf["name"], wait)
                raise ProviderUnavailable(f"{conf['name']} rate limited", [f"{label} 429"])
            if resp.status_code >= 500:
                last = f"{label} {resp.status_code}"
                ks.fails += 1
                if attempt == 0:
                    await asyncio.sleep((0.5 * 2 ** attempt) + random.random() * 0.5)
                    continue
                break
            if resp.status_code >= 400:  # our request is wrong; do not hammer the provider
                st.last_error = f"HTTP {resp.status_code}"
                raise ProviderUnavailable(f"{conf['name']} rejected the request ({resp.status_code})", [f"{label} {resp.status_code}"])
            ks.fails = 0
            return resp, label
        if ks.fails >= 3:
            ks.open_until = time.monotonic() + 60
            ks.fails = 0
    st.last_error = last
    raise ProviderUnavailable(f"{conf['name']} unavailable: {last}", [last])


async def chat(messages: list[dict], *, tools: list[dict] | None = None, max_tokens: int | None = None,
               temperature: float = 0.1, transport: httpx.AsyncBaseTransport | None = None) -> ChatResult:
    order = chat_order()
    if not order:
        raise ProviderUnavailable("No AI provider is configured (set DEEPSEEK_API_KEY or GROQ_API_KEYS)")
    attempts: list[str] = []
    async with httpx.AsyncClient(transport=transport) as client:
        for conf in order:
            body = {"model": conf["model"], "messages": messages, "temperature": temperature,
                    "max_tokens": max_tokens or settings.AI_MAX_OUTPUT_TOKENS}
            if tools:
                body["tools"], body["tool_choice"] = tools, "auto"
            st = _state(conf["name"], len(conf["keys"]))
            try:
                resp, label = await _post(client, conf, "/chat/completions", json=body)
                attempts.append(label)
                j = resp.json()
                msg = j["choices"][0]["message"]
                u = j.get("usage") or {}
                i, o = int(u.get("prompt_tokens", 0)), int(u.get("completion_tokens", 0))
                st.ok_calls += 1
                return ChatResult(conf["name"], j.get("model", conf["model"]), msg, i, o, _cost(conf["model"], i, o), attempts)
            except ProviderUnavailable as e:
                st.failed_calls += 1
                attempts.extend(e.attempts or [e.reason])
                log.info("AI chat failover from %s: %s", conf["name"], e.reason)
            except (ValueError, KeyError, IndexError) as e:
                st.failed_calls += 1
                attempts.append(f"{conf['name']} bad response ({type(e).__name__})")
    raise ProviderUnavailable("All AI providers are unavailable right now", attempts)


@dataclass
class Transcript:
    text: str
    language: str | None
    duration_ms: int
    model: str
    est_cost_micro_usd: int


async def transcribe(audio: bytes, filename: str, content_type: str, language: str | None = None,
                     transport: httpx.AsyncBaseTransport | None = None) -> Transcript:
    conf = {"name": "groq", "base": settings.GROQ_BASE_URL.rstrip("/"), "model": settings.GROQ_STT_MODEL, "keys": settings.groq_keys}
    if not conf["keys"]:
        raise ProviderUnavailable("Speech-to-text is not configured (set GROQ_API_KEYS)")
    data = {"model": conf["model"], "response_format": "verbose_json", "temperature": "0",
            # vocabulary hint keeps restaurant words and Bangla-English mixing accurate
            "prompt": "রেস্টুরেন্ট ব্যবসা: বিক্রি, অর্ডার, লাভ, খরচ, টেবিল, স্টক, revenue, sales, profit, bKash, Nagad।"}
    if language in ("bn", "en"):
        data["language"] = language
    async with httpx.AsyncClient(transport=transport) as client:
        resp, _ = await _post(client, conf, "/audio/transcriptions", files={"file": (filename, audio, content_type)}, data=data)
    j = resp.json()
    dur = float(j.get("duration") or 0)
    return Transcript(text=(j.get("text") or "").strip(), language=j.get("language"), duration_ms=int(dur * 1000), model=conf["model"],
                      est_cost_micro_usd=int(max(dur, 10) / 3600 * WHISPER_PER_HOUR.get(conf["model"], 0.111) * 1_000_000))


def reset_state() -> None:  # tests
    with _LOCK:
        _STATE.clear()
