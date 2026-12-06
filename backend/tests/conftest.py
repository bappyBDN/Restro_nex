"""Test environment for the AI Copilot suite.

AI tests run against an ISOLATED database (`<your db>_ai_test` on the same Postgres server), never the live one.
It is created and migrated on first use, seeded with the demo restaurant (tenant A) plus a second restaurant
(tenant B) with exactly known figures. Real AI providers are disabled: provider behaviour is simulated with
httpx.MockTransport.
"""
import os
import re
from pathlib import Path

_ENV = Path(__file__).resolve().parents[1] / ".env"


def _read_env() -> dict:
    out = {}
    if _ENV.exists():
        for line in _ENV.read_text(encoding="utf-8").splitlines():
            m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$", line)
            if m and not line.lstrip().startswith("#"):
                out[m.group(1)] = m.group(2).strip().strip("'\"")
    return out


_vals = _read_env()
_LIVE_URL = os.environ.get("DATABASE_URL") or _vals.get("DATABASE_URL", "")
TEST_DB = None
if _LIVE_URL and "_ai_test" not in _LIVE_URL:
    m = re.match(r"^(postgres(?:ql)?(?:\+\w+)?://[^/]+/)([^?]+)(.*)$", _LIVE_URL)
    if m:
        TEST_DB = f"{m.group(2)}_ai_test"
        os.environ["RESTONEX_LIVE_DATABASE_URL"] = _LIVE_URL
        os.environ["DATABASE_URL"] = f"{m.group(1)}{TEST_DB}{m.group(3)}"
os.environ["RUN_WORKER"] = "false"
os.environ["OTP_DEV_MODE"] = "true"
os.environ["TTS_ENGINES"] = ""  # tests never call real voice services
for k in ("DEEPSEEK_API_KEY", "GROQ_API_KEYS", "HF_TOKEN", "AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION", "SMTP_HOST"):
    os.environ[k] = ""
