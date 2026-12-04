from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", extra="ignore")

    DATABASE_URL: str
    JWT_SECRET: str = "dev-secret"
    JWT_ALG: str = "HS256"
    ACCESS_TOKEN_MINUTES: int = 60 * 12
    CUSTOMER_TOKEN_DAYS: int = 30
    PUBLIC_APP_URL: str = "http://localhost:5173"
    RENDER_EXTERNAL_URL: str = ""
    CORS_ORIGINS: str = "http://localhost:5173"
    OTP_DEV_MODE: bool = True
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = "RestoNex <no-reply@restonex.local>"
    SMTP_TLS: bool = True
    RUN_WORKER: bool = True

    # ---- RestroNex AI Copilot (খবর নিন) -------------------------------------------------
    AI_ENABLED: bool = True
    AI_DB_ROLE: str = "restonex_ai_reader"          # SELECT-only Postgres role with row-level security
    AI_QUERY_TIMEOUT_MS: int = 5000
    DEEPSEEK_API_KEY: str = ""
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"
    DEEPSEEK_MODEL: str = "deepseek-chat"
    GROQ_API_KEYS: str = ""                          # comma-separated; same Groq organization quota applies
    GROQ_BASE_URL: str = "https://api.groq.com/openai/v1"
    GROQ_CHAT_MODEL: str = "llama-3.3-70b-versatile"
    GROQ_STT_MODEL: str = "whisper-large-v3"
    AI_PRIMARY_PROVIDER: str = "deepseek"            # deepseek | groq
    AI_REQUEST_TIMEOUT_S: float = 20.0
    AI_MAX_OUTPUT_TOKENS: int = 400
    AI_MAX_TOOL_CALLS: int = 4
    AZURE_SPEECH_KEY: str = ""
    AZURE_SPEECH_REGION: str = ""
    AZURE_TTS_VOICE_BN: str = "bn-BD-NabanitaNeural"
    AZURE_TTS_VOICE_EN: str = "en-US-JennyNeural"
    HF_TOKEN: str = ""
    # Hugging Face TTS is opt-in: facebook/mms-tts-* is CC-BY-NC (non-commercial) and is not served by HF inference providers
    HF_TTS_ENABLED: bool = False
    # text-to-speech engine order; edge and gtts need no key (free, unofficial endpoints)
    TTS_ENGINES: str = "azure,edge,gtts"
    EDGE_TTS_VOICE_BN: str = "bn-BD-NabanitaNeural"
    EDGE_TTS_VOICE_EN: str = "en-US-AriaNeural"
    HF_TTS_MODEL_BN: str = "facebook/mms-tts-ben"
    HF_TTS_MODEL_EN: str = "facebook/mms-tts-eng"
    HF_INFERENCE_URL: str = "https://router.huggingface.co/hf-inference/models"
    AI_MAX_AUDIO_SECONDS: int = 30
    AI_MAX_AUDIO_BYTES: int = 3_000_000
    AI_MAX_CONCURRENT_PER_TENANT: int = 2
    AI_HISTORY_RETENTION_DAYS: int = 90
    # per-plan limits: "plan:daily/monthly,plan:daily/monthly" (requests). Unknown plans use "default".
    AI_PLAN_LIMITS: str = "starter:30/600,growth:100/2500,chain:500/15000,default:50/1000"
    AI_MONTHLY_BUDGET_USD: float = 5.0               # per tenant, provider cost estimate ceiling

    @model_validator(mode="after")
    def resolve_public_url(self):
        # Render supplies its public HTTPS origin even when PUBLIC_APP_URL was omitted.
        url = self.PUBLIC_APP_URL.strip().rstrip("/")
        if self.RENDER_EXTERNAL_URL and (not url or urlsplit(url).hostname in {"localhost", "127.0.0.1", "::1", "0.0.0.0"}):
            url = self.RENDER_EXTERNAL_URL.strip().rstrip("/")
        if not url or urlsplit(url).scheme not in {"http", "https"} or not urlsplit(url).netloc:
            raise ValueError("PUBLIC_APP_URL must be an absolute http(s) URL")
        self.PUBLIC_APP_URL = url
        return self

    @property
    def sqlalchemy_url(self) -> str:
        url = self.DATABASE_URL
        if url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        return url

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def smtp_enabled(self) -> bool:
        return bool(self.SMTP_HOST)

    @property
    def groq_keys(self) -> list[str]:
        return [k.strip() for k in self.GROQ_API_KEYS.split(",") if k.strip()]

    def plan_limits(self, plan: str | None) -> tuple[int, int]:
        table = {}
        for part in self.AI_PLAN_LIMITS.split(","):
            if ":" in part and "/" in part:
                name, lim = part.split(":", 1)
                d, m = lim.split("/", 1)
                table[name.strip()] = (int(d), int(m))
        return table.get((plan or "").strip(), table.get("default", (50, 1000)))


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
