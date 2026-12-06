import hashlib
import secrets
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from .config import settings

CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def hash_password(raw: str) -> str:
    return bcrypt.hashpw(raw.encode(), bcrypt.gensalt(rounds=10)).decode()


def verify_password(raw: str, hashed: str | None) -> bool:
    if not hashed:
        return False
    try:
        return bcrypt.checkpw(raw.encode(), hashed.encode())
    except ValueError:
        return False


def create_token(sub: str, kind: str, extra: dict | None = None, minutes: int | None = None) -> str:
    now = datetime.now(timezone.utc)
    ttl = timedelta(minutes=minutes or settings.ACCESS_TOKEN_MINUTES)
    payload = {"sub": sub, "kind": kind, "iat": now, "exp": now + ttl, **(extra or {})}
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALG)


def decode_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, settings.JWT_SECRET, algorithms=[settings.JWT_ALG])
    except jwt.PyJWTError:
        return None


def new_opaque_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def random_code(length: int = 8) -> str:
    return "".join(secrets.choice(CROCKFORD) for _ in range(length))


def otp_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def otp_hash(code: str, value: str) -> str:
    return sha256(f"{settings.JWT_SECRET}:{value}:{code}")
