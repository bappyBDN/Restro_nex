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


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
