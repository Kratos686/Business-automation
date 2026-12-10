import logging
import os
import secrets
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
MEMORY_DIR = ROOT_DIR / "memory"
DATABASE_URL = os.getenv("AMEERA_DATABASE_URL")
ENVIRONMENT = os.getenv("AMEERA_ENVIRONMENT", "development").lower()

JWT_SECRET_KEY = os.getenv("AMEERA_JWT_SECRET_KEY")
if not JWT_SECRET_KEY:
    if ENVIRONMENT == "production":
        raise RuntimeError("AMEERA_JWT_SECRET_KEY is required in production.")
    JWT_SECRET_KEY = secrets.token_urlsafe(48)
    logging.getLogger(__name__).warning(
        "Using an ephemeral development signing key; sessions expire when the API restarts."
    )

ACCESS_TOKEN_MINUTES = int(os.getenv("AMEERA_ACCESS_TOKEN_MINUTES", "30"))
OLLAMA_HOST = os.getenv("AMEERA_OLLAMA_HOST", "http://localhost:11434").rstrip("/")
OLLAMA_MODEL = os.getenv("AMEERA_OLLAMA_MODEL", "llama3.2:1b")
OLLAMA_TIMEOUT_SECONDS = float(os.getenv("AMEERA_OLLAMA_TIMEOUT_SECONDS", "45"))
COOKIE_SECURE = os.getenv(
    "AMEERA_COOKIE_SECURE",
    "true" if ENVIRONMENT == "production" else "false",
).lower() == "true"
COOKIE_SAMESITE = os.getenv("AMEERA_COOKIE_SAMESITE", "lax").lower()
if COOKIE_SAMESITE not in {"lax", "strict", "none"}:
    raise RuntimeError("AMEERA_COOKIE_SAMESITE must be lax, strict, or none.")
if COOKIE_SAMESITE == "none" and not COOKIE_SECURE:
    raise RuntimeError("AMEERA_COOKIE_SECURE=true is required when SameSite=None.")
CORS_DEFAULT = "" if ENVIRONMENT == "production" else (
    "http://localhost:5173,http://localhost:8000"
)
CORS_ORIGINS = tuple(
    origin.strip()
    for origin in os.getenv("AMEERA_CORS_ORIGINS", CORS_DEFAULT).split(",")
    if origin.strip()
)
