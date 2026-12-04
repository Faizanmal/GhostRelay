"""Validated configuration with environment profiles.

Rules (see docs/development/setup.md):
- Every setting is read from `GR_*` environment variables, optionally via `.env` and `.env.<profile>`.
- Dependencies are opt-in via `GR_ENABLED_DEPENDENCIES` so Compose profiles can start selectively.
- Enabling a dependency requires its connection settings (fail fast at startup).
- Hardened profiles (staging, production) reject development defaults and debug output.
"""

from __future__ import annotations

import os
from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


# In a source checkout this is the repository root. In the Docker image the code sits at /app/src, so there is
# no such directory: configuration then comes only from environment variables (and `parents[4]` would crash).
def find_repo_root(module_file: Path) -> Path | None:
    parents = module_file.resolve().parents
    return parents[4] if len(parents) > 4 else None


REPO_ROOT: Path | None = find_repo_root(Path(__file__))

# Values that must never be accepted in hardened profiles.
_WEAK_SECRETS = frozenset({"", "changeme", "password", "postgres", "ghostrelay", "secret", "admin"})


class Profile(StrEnum):
    LOCAL = "local"
    TEST = "test"
    CI = "ci"
    STAGING = "staging"
    PRODUCTION = "production"

    @property
    def hardened(self) -> bool:
        return self in {Profile.STAGING, Profile.PRODUCTION}


class Dependency(StrEnum):
    POSTGRES = "postgres"
    REDIS = "redis"
    NATS = "nats"
    MQTT = "mqtt"
    S3 = "s3"


class ConfigError(ValueError):
    """Raised when configuration is invalid. Messages never include secret values."""


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GR_", extra="ignore", case_sensitive=False)

    env: Profile = Profile.LOCAL
    service_name: str = "ghostrelay-api"
    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    debug: bool = False
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    log_format: Literal["json", "console"] = "json"
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    enabled_dependencies: Annotated[frozenset[Dependency], NoDecode] = frozenset()
    probe_timeout_seconds: float = Field(default=2.0, gt=0, le=30)

    database_url: SecretStr | None = None
    redis_url: SecretStr | None = None
    nats_url: str | None = None
    nats_user: str | None = None
    nats_password: SecretStr | None = None
    nats_stream: str = "GHOST_EVENTS"
    # Tenant-scoped subjects (ADR 0020): gr.ws.<workspaceId>.events.<...>
    nats_subjects: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["gr.ws.*.events.>"]
    )
    mqtt_host: str | None = None
    mqtt_port: int = Field(default=1883, ge=1, le=65535)
    mqtt_user: str | None = None
    mqtt_password: SecretStr | None = None
    s3_endpoint_url: str | None = None
    s3_bucket: str = "ghostrelay-blobs"
    s3_region: str = "us-east-1"
    s3_access_key: str | None = None
    s3_secret_key: SecretStr | None = None

    otel_endpoint: str | None = None

    # Identity (ADR 0020)
    key_encryption_key: SecretStr | None = None  # base64url, 32 bytes; wraps workspace signing keys
    session_idle_minutes: int = Field(default=720, ge=5, le=10_080)
    session_absolute_hours: int = Field(default=168, ge=1, le=2_160)
    cookie_secure: bool | None = None  # default: True except in local/test/ci
    trust_proxy_headers: bool = False  # honor X-Forwarded-For (set when behind the web proxy)
    signup_enabled: bool = True
    request_skew_seconds: int = Field(default=300, ge=30, le=900)
    invitation_ttl_hours: int = Field(default=72, ge=1, le=720)
    enrollment_ttl_seconds: int = Field(default=300, ge=60, le=3600)
    login_max_failures: int = Field(default=5, ge=3, le=20)
    login_lockout_minutes: int = Field(default=15, ge=1, le=1440)
    # Per-client-IP limits on anonymous auth endpoints (identity/ratelimit.py). Behind the web proxy all
    # browsers share one IP unless trust_proxy_headers is set, so the defaults allow normal shared use.
    auth_rate_window_seconds: int = Field(default=300, ge=10, le=86400)
    auth_rate_failed_logins_per_ip: int = Field(default=50, ge=5, le=10000)
    auth_rate_signups_per_ip: int = Field(default=30, ge=3, le=10000)
    oidc_issuer: str | None = None
    oidc_client_id: str | None = None
    oidc_client_secret: SecretStr | None = None
    oidc_redirect_uri: str | None = None  # e.g. http://127.0.0.1:3000/hub/v1/auth/oidc/callback
    oidc_scopes: str = "openid email profile"

    # Knowledge Hub (ADR 0028)
    kb_max_upload_bytes: int = Field(default=5_000_000, ge=1_024, le=25_000_000)
    kb_max_chunks_per_version: int = Field(default=2_000, ge=10, le=20_000)
    kb_max_uploads_per_minute: int = Field(default=30, ge=1, le=1_000)
    kb_chunk_target_chars: int = Field(default=900, ge=200, le=4_000)
    kb_chunk_overlap_chars: int = Field(default=120, ge=0, le=1_000)
    kb_auto_process: bool = True  # run ingestion in a FastAPI background task after upload
    kb_worker_lease_seconds: int = Field(default=300, ge=10, le=3_600)
    kb_retry_backoff_seconds: int = Field(default=15, ge=1, le=3_600)
    kb_embedding_provider: Literal["hashing", "openai_compatible"] = "hashing"
    kb_embedding_model: str | None = None  # required for openai_compatible
    kb_embedding_dim: int = Field(default=256, ge=8, le=3_072)
    kb_embedding_base_url: str | None = None
    kb_embedding_api_key: SecretStr | None = None
    kb_embedding_locality: Literal["local", "edge", "cloud"] = "local"
    kb_answer_provider: Literal["extractive", "openai_compatible"] = "extractive"
    kb_answer_model: str | None = None
    kb_answer_base_url: str | None = None
    kb_answer_api_key: SecretStr | None = None
    kb_answer_locality: Literal["local", "edge", "cloud"] = "local"
    # Cloud providers receive document text. Off by default; an operator must opt in.
    kb_allow_off_node: bool = False

    @property
    def secure_cookies(self) -> bool:
        if self.cookie_secure is not None:
            return self.cookie_secure
        return self.env not in {Profile.LOCAL, Profile.TEST, Profile.CI}

    @property
    def oidc_enabled(self) -> bool:
        return bool(self.oidc_issuer and self.oidc_client_id and self.oidc_redirect_uri)

    @field_validator("enabled_dependencies", mode="before")
    @classmethod
    def _split_dependencies(cls, value: object) -> object:
        if isinstance(value, str):
            return frozenset(Dependency(item.strip()) for item in value.split(",") if item.strip())
        return value

    @field_validator("cors_origins", "nats_subjects", mode="before")
    @classmethod
    def _split_list(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @model_validator(mode="after")
    def _validate_profile_rules(self) -> Settings:
        problems = [
            *self._missing_dependency_settings(),
            *self._hardened_problems(),
            *self._kek_problems(),
            *self._kb_problems(),
        ]
        if problems:
            raise ConfigError("Invalid configuration: " + "; ".join(problems))
        return self

    def _missing_dependency_settings(self) -> list[str]:
        required: dict[Dependency, dict[str, object]] = {
            Dependency.POSTGRES: {"GR_DATABASE_URL": self.database_url},
            Dependency.REDIS: {"GR_REDIS_URL": self.redis_url},
            Dependency.NATS: {"GR_NATS_URL": self.nats_url},
            Dependency.MQTT: {"GR_MQTT_HOST": self.mqtt_host},
            Dependency.S3: {
                "GR_S3_ENDPOINT_URL": self.s3_endpoint_url,
                "GR_S3_ACCESS_KEY": self.s3_access_key,
                "GR_S3_SECRET_KEY": self.s3_secret_key,
            },
        }
        problems: list[str] = []
        for dependency in sorted(self.enabled_dependencies):
            missing = [name for name, value in required[dependency].items() if value is None]
            if missing:
                problems.append(
                    f"dependency '{dependency}' is enabled but {', '.join(missing)} unset"
                )
        return problems

    def _kb_problems(self) -> list[str]:
        problems: list[str] = []
        if self.kb_chunk_overlap_chars >= self.kb_chunk_target_chars:
            problems.append("GR_KB_CHUNK_OVERLAP_CHARS must be smaller than the chunk target")
        for label, provider, base_url, model, locality in (
            (
                "EMBEDDING",
                self.kb_embedding_provider == "openai_compatible",
                self.kb_embedding_base_url,
                self.kb_embedding_model,
                self.kb_embedding_locality,
            ),
            (
                "ANSWER",
                self.kb_answer_provider == "openai_compatible",
                self.kb_answer_base_url,
                self.kb_answer_model,
                self.kb_answer_locality,
            ),
        ):
            if not provider:
                continue
            if not base_url or not model:
                problems.append(f"GR_KB_{label}_BASE_URL and GR_KB_{label}_MODEL are required")
            elif not base_url.startswith(("http://", "https://")):
                problems.append(f"GR_KB_{label}_BASE_URL must be http(s)")
            if locality == "cloud" and not self.kb_allow_off_node:
                problems.append(
                    f"GR_KB_{label}_LOCALITY=cloud sends document text off-node; "
                    "set GR_KB_ALLOW_OFF_NODE=true to allow it"
                )
        return problems

    def _kek_problems(self) -> list[str]:
        if self.key_encryption_key is None:
            return []
        import base64
        import binascii

        raw = self.key_encryption_key.get_secret_value()
        try:
            decoded = base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))
        except binascii.Error, ValueError:
            return ["GR_KEY_ENCRYPTION_KEY must be base64url"]
        if len(decoded) != 32:
            return ["GR_KEY_ENCRYPTION_KEY must decode to 32 bytes"]
        return []

    def kek_bytes(self) -> bytes:
        if self.key_encryption_key is None:
            msg = "GR_KEY_ENCRYPTION_KEY is not configured"
            raise ConfigError(msg)
        import base64

        raw = self.key_encryption_key.get_secret_value()
        return base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))

    def _hardened_problems(self) -> list[str]:
        if not self.env.hardened:
            return []
        problems: list[str] = []
        if self.debug:
            problems.append(f"GR_DEBUG must be false in profile '{self.env}'")
        if self.log_format != "json":
            problems.append(f"GR_LOG_FORMAT must be 'json' in profile '{self.env}'")
        if "*" in self.cors_origins:
            problems.append("GR_CORS_ORIGINS must not contain '*'")
        if Dependency.POSTGRES in self.enabled_dependencies and self.key_encryption_key is None:
            problems.append("GR_KEY_ENCRYPTION_KEY is required (wraps workspace signing keys)")
        if self.cookie_secure is False:
            problems.append(f"GR_COOKIE_SECURE must not be false in profile '{self.env}'")
        if self.oidc_issuer and not self.oidc_issuer.startswith("https://"):
            problems.append("GR_OIDC_ISSUER must use https")
        secrets: dict[str, str | None] = {
            "GR_DATABASE_URL password": _url_password(self.database_url),
            "GR_REDIS_URL password": _url_password(self.redis_url),
            "GR_NATS_PASSWORD": _secret(self.nats_password),
            "GR_MQTT_PASSWORD": _secret(self.mqtt_password),
            "GR_S3_SECRET_KEY": _secret(self.s3_secret_key),
        }
        enabled_names = {
            "GR_DATABASE_URL password": Dependency.POSTGRES,
            "GR_REDIS_URL password": Dependency.REDIS,
            "GR_NATS_PASSWORD": Dependency.NATS,
            "GR_MQTT_PASSWORD": Dependency.MQTT,
            "GR_S3_SECRET_KEY": Dependency.S3,
        }
        for name, value in secrets.items():
            if enabled_names[name] in self.enabled_dependencies and (
                value is None or value.lower() in _WEAK_SECRETS or len(value) < 16
            ):
                problems.append(f"{name} is missing, weak or shorter than 16 characters")
        return problems

    def public_summary(self) -> dict[str, object]:
        """Non-secret view of the configuration (safe for logs and /v1/info)."""
        return {
            "profile": self.env.value,
            "service": self.service_name,
            "enabled_dependencies": sorted(d.value for d in self.enabled_dependencies),
            "log_level": self.log_level,
            "log_format": self.log_format,
            "otel_enabled": self.otel_endpoint is not None,
        }


def _secret(value: SecretStr | None) -> str | None:
    return None if value is None else value.get_secret_value()


def _url_password(value: SecretStr | None) -> str | None:
    if value is None:
        return None
    from urllib.parse import urlsplit

    return urlsplit(value.get_secret_value()).password


def env_files(profile: str) -> tuple[Path, ...]:
    """`.env` then `.env.<profile>` from the repo root. Later files override earlier ones.

    Empty when there is no repository root (container image): settings then come from the environment only.
    """
    if REPO_ROOT is None:
        return ()
    return (REPO_ROOT / ".env", REPO_ROOT / f".env.{profile}")


def load_settings() -> Settings:
    """Load and validate settings. Raises ConfigError with a message that never contains values."""
    profile = os.environ.get("GR_ENV", "local")
    try:
        return Settings(_env_file=env_files(profile))
    except ValidationError as exc:
        details = "; ".join(
            f"{'.'.join(str(part) for part in err['loc']) or 'settings'}: {err['msg']}"
            for err in exc.errors(include_input=False, include_url=False, include_context=False)
        )
        raise ConfigError(f"Invalid configuration: {details}") from None


@lru_cache
def get_settings() -> Settings:
    return load_settings()
