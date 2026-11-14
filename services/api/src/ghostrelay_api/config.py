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

REPO_ROOT = Path(__file__).resolve().parents[4]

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
    nats_subjects: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["gr.events.>"])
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
        problems = [*self._missing_dependency_settings(), *self._hardened_problems()]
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
    """`.env` then `.env.<profile>` from the repo root. Later files override earlier ones."""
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
