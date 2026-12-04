"""Text-to-speech for verified answers.

Engines are tried in TTS_ENGINES order (default azure,edge,gtts):
  azure — Azure Speech with your key (bn-BD-NabanitaNeural / PradeepNeural), the supported commercial option
  edge  — the same Microsoft bn-BD neural voices via the free `edge-tts` client (no key; unofficial endpoint)
  gtts  — Google Translate Bangla voice via `gTTS` (no key; unofficial endpoint)
  hf    — Hugging Face MMS (opt-in, non-commercial licence, not served by HF inference today)
If none works the browser falls back to its own speech voice and the text answer stays. Input is always the stored, validated answer text, normalized so numbers are spoken as words.
"""
import asyncio
import html
import io
import logging
import time
from collections import OrderedDict

import httpx

from app.core.config import settings

log = logging.getLogger("restonex.ai.speech")
_voice_cache: dict = {}
_hf_down_until: dict = {}


class TTSUnavailable(Exception):
    pass


async def _azure_voice_ok(voice: str, client: httpx.AsyncClient) -> bool:
    key = (settings.AZURE_SPEECH_REGION, voice)
    hit = _voice_cache.get(key)
    if hit and hit[1] > time.monotonic():
        return hit[0]
    try:
        r = await client.get(f"https://{settings.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/voices/list",
                             headers={"Ocp-Apim-Subscription-Key": settings.AZURE_SPEECH_KEY}, timeout=8)
        ok = r.status_code == 200 and any(v.get("ShortName") == voice for v in r.json())
    except (httpx.HTTPError, ValueError):
        ok = False
    _voice_cache[key] = (ok, time.monotonic() + 3600)
    return ok


async def _azure(text: str, lang: str, rate: float, client: httpx.AsyncClient) -> tuple[bytes, str, str]:
    voice = settings.AZURE_TTS_VOICE_BN if lang == "bn" else settings.AZURE_TTS_VOICE_EN
    if not await _azure_voice_ok(voice, client):
        raise TTSUnavailable(f"Azure voice {voice} not available in region {settings.AZURE_SPEECH_REGION}")
    xml_lang = "bn-BD" if lang == "bn" else "en-US"
    pct = int(round((rate - 1.0) * 100))
    ssml = (f"<speak version='1.0' xml:lang='{xml_lang}'><voice name='{voice}'><prosody rate='{pct:+d}%'>"
            f"{html.escape(text)}</prosody></voice></speak>")
    r = await client.post(f"https://{settings.AZURE_SPEECH_REGION}.tts.speech.microsoft.com/cognitiveservices/v1",
                          headers={"Ocp-Apim-Subscription-Key": settings.AZURE_SPEECH_KEY, "Content-Type": "application/ssml+xml",
                                   "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3", "User-Agent": "restonex"},
                          content=ssml.encode("utf-8"), timeout=15)
    if r.status_code != 200:
        raise TTSUnavailable(f"Azure TTS HTTP {r.status_code}")
    return r.content, "audio/mpeg", f"azure:{voice}"


async def _hf(text: str, lang: str, client: httpx.AsyncClient) -> tuple[bytes, str, str]:
    model = settings.HF_TTS_MODEL_BN if lang == "bn" else settings.HF_TTS_MODEL_EN
    if _hf_down_until.get(model, 0) > time.monotonic():
        raise TTSUnavailable(f"HF model {model} recently unavailable")
    r = await client.post(f"{settings.HF_INFERENCE_URL.rstrip('/')}/{model}", headers={"Authorization": f"Bearer {settings.HF_TOKEN}"},
                          json={"inputs": text}, timeout=30)
    ctype = r.headers.get("content-type", "")
    if r.status_code != 200 or not ctype.startswith("audio"):
        if r.status_code in (404, 410, 400):  # model not served by the inference provider: stop retrying for a while
            _hf_down_until[model] = time.monotonic() + 1800
        raise TTSUnavailable(f"HF TTS HTTP {r.status_code}")
    return r.content, ctype.split(";")[0], f"hf:{model}"


async def _edge(text: str, lang: str, rate: float) -> tuple[bytes, str, str]:
    import edge_tts
    voice = settings.EDGE_TTS_VOICE_BN if lang == "bn" else settings.EDGE_TTS_VOICE_EN
    pct = int(round((rate - 1.0) * 100))
    buf = bytearray()

    async def run():
        async for chunk in edge_tts.Communicate(text, voice, rate=f"{pct:+d}%").stream():
            if chunk["type"] == "audio":
                buf.extend(chunk["data"])
    try:
        await asyncio.wait_for(run(), timeout=20)
    except Exception as e:  # network, protocol change or timeout → next engine
        raise TTSUnavailable(f"edge-tts {type(e).__name__}") from e
    if not buf:
        raise TTSUnavailable("edge-tts returned no audio")
    return bytes(buf), "audio/mpeg", f"edge:{voice}"


async def _gtts(text: str, lang: str, rate: float) -> tuple[bytes, str, str]:
    from gtts import gTTS

    def run() -> bytes:
        b = io.BytesIO()
        gTTS(text, lang="bn" if lang == "bn" else "en", tld="com", slow=rate < 0.85).write_to_fp(b)
        return b.getvalue()
    try:
        data = await asyncio.wait_for(asyncio.to_thread(run), timeout=20)
    except Exception as e:
        raise TTSUnavailable(f"gTTS {type(e).__name__}") from e
    if not data:
        raise TTSUnavailable("gTTS returned no audio")
    return data, "audio/mpeg", "gtts"


def configured() -> list[str]:
    out = []
    for name in [e.strip().lower() for e in settings.TTS_ENGINES.split(",") if e.strip()]:
        if name == "azure" and settings.AZURE_SPEECH_KEY and settings.AZURE_SPEECH_REGION:
            out.append("azure")
        elif name in ("edge", "gtts"):
            out.append(name)
        elif name in ("hf", "huggingface") and settings.HF_TOKEN and settings.HF_TTS_ENABLED:
            out.append("huggingface")
    return out


_audio_cache: "OrderedDict[tuple, tuple[bytes, str, str]]" = OrderedDict()
_CACHE_MAX = 64  # ~4 MB of recent answers; replay and repeat answers are instant


async def synthesize(text: str, lang: str, rate: float = 1.0, transport: httpx.AsyncBaseTransport | None = None) -> tuple[bytes, str, str]:
    """Return (audio bytes, content type, engine). Raises TTSUnavailable when no engine works."""
    key = (text, lang, round(rate, 2), settings.TTS_ENGINES)
    if transport is None and key in _audio_cache:
        _audio_cache.move_to_end(key)
        return _audio_cache[key]
    out = await _synthesize(text, lang, rate, transport)
    if transport is None:
        _audio_cache[key] = out
        while len(_audio_cache) > _CACHE_MAX:
            _audio_cache.popitem(last=False)
    return out


async def _synthesize(text: str, lang: str, rate: float, transport: httpx.AsyncBaseTransport | None) -> tuple[bytes, str, str]:
    errors = []
    async with httpx.AsyncClient(transport=transport) as client:
        for engine in configured():
            try:
                if engine == "azure":
                    return await _azure(text, lang, rate, client)
                if engine == "edge":
                    return await _edge(text, lang, rate)
                if engine == "gtts":
                    return await _gtts(text, lang, rate)
                if engine == "huggingface":
                    return await _hf(text, lang, client)
            except (TTSUnavailable, httpx.HTTPError) as e:
                log.warning("tts engine %s failed: %s", engine, e)
                errors.append(str(e))
    raise TTSUnavailable("; ".join(errors) or "No text-to-speech engine configured")
