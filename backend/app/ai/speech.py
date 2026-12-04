"""Text-to-speech for verified answers.

Order: Azure Speech (bn-BD-NabanitaNeural / bn-BD-PradeepNeural, most natural Bangladesh Bangla) → Hugging Face
Inference (facebook/mms-tts-ben, open-source MMS model, uses HF_TOKEN) → none (the browser falls back to its own
speech voice). Input is always the stored, validated answer text, normalized so numbers are spoken as words.
"""
import html
import logging
import time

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


def configured() -> list[str]:
    out = []
    if settings.AZURE_SPEECH_KEY and settings.AZURE_SPEECH_REGION:
        out.append("azure")
    if settings.HF_TOKEN and settings.HF_TTS_ENABLED:
        out.append("huggingface")
    return out


async def synthesize(text: str, lang: str, rate: float = 1.0, transport: httpx.AsyncBaseTransport | None = None) -> tuple[bytes, str, str]:
    """Return (audio bytes, content type, engine). Raises TTSUnavailable when no engine works."""
    errors = []
    async with httpx.AsyncClient(transport=transport) as client:
        if "azure" in configured():
            try:
                return await _azure(text, lang, rate, client)
            except (TTSUnavailable, httpx.HTTPError) as e:
                errors.append(str(e))
        if "huggingface" in configured():
            try:
                return await _hf(text, lang, client)
            except (TTSUnavailable, httpx.HTTPError) as e:
                errors.append(str(e))
    raise TTSUnavailable("; ".join(errors) or "No text-to-speech engine configured")
