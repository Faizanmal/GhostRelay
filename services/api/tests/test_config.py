from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from ghostrelay_api.config import ConfigError, Dependency, Profile, Settings, load_settings

STRONG = "x" * 24


def make(**overrides: Any) -> Settings:
    return Settings(_env_file=None, **overrides)


def test_defaults_are_safe_and_dependencies_disabled() -> None:
    settings = make()
    assert settings.env is Profile.LOCAL
    assert settings.enabled_dependencies == frozenset()
    assert settings.debug is False
    assert settings.host == "127.0.0.1"


def test_enabled_dependencies_parse_from_comma_separated_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GR_ENABLED_DEPENDENCIES", "redis, nats")
    monkeypatch.setenv("GR_REDIS_URL", "redis://localhost:6379/0")
    monkeypatch.setenv("GR_NATS_URL", "nats://localhost:4222")
    settings = Settings(_env_file=None)
    assert settings.enabled_dependencies == {Dependency.REDIS, Dependency.NATS}


def test_unknown_dependency_is_rejected() -> None:
    with pytest.raises(ValueError, match="bogus"):
        make(enabled_dependencies="bogus")


@pytest.mark.parametrize(
    ("dependency", "expected"),
    [
        ("postgres", "GR_DATABASE_URL"),
        ("redis", "GR_REDIS_URL"),
        ("nats", "GR_NATS_URL"),
        ("mqtt", "GR_MQTT_HOST"),
        ("s3", "GR_S3_ENDPOINT_URL"),
    ],
)
def test_enabled_dependency_requires_its_settings(dependency: str, expected: str) -> None:
    with pytest.raises(ValidationError, match=expected):
        make(enabled_dependencies=dependency)


def test_production_rejects_debug_console_logs_and_wildcard_cors() -> None:
    with pytest.raises(ValidationError) as excinfo:
        make(env="production", debug=True, log_format="console", cors_origins="*")
    message = str(excinfo.value)
    assert "GR_DEBUG" in message
    assert "GR_LOG_FORMAT" in message
    assert "GR_CORS_ORIGINS" in message


@pytest.mark.parametrize("weak", ["postgres", "changeme", "short"])
def test_production_rejects_weak_database_password(weak: str) -> None:
    with pytest.raises(ValidationError, match="GR_DATABASE_URL password"):
        make(
            env="production",
            enabled_dependencies="postgres",
            database_url=f"postgresql+psycopg://app:{weak}@db:5432/ghostrelay",
        )


def test_production_accepts_strong_secrets() -> None:
    settings = make(
        env="production",
        enabled_dependencies="postgres,redis",
        database_url=f"postgresql+psycopg://app:{STRONG}@db:5432/ghostrelay",
        redis_url=f"redis://:{STRONG}@cache:6379/0",
        key_encryption_key="a" * 43,
    )
    assert settings.env.hardened


def test_weak_secrets_are_allowed_in_local_profile() -> None:
    settings = make(
        enabled_dependencies="postgres",
        database_url="postgresql+psycopg://postgres:postgres@localhost:5432/ghostrelay",
    )
    assert Dependency.POSTGRES in settings.enabled_dependencies


def test_public_summary_contains_no_secrets() -> None:
    settings = make(
        enabled_dependencies="postgres",
        database_url=f"postgresql+psycopg://app:{STRONG}@db:5432/ghostrelay",
    )
    assert STRONG not in repr(settings.public_summary())
    assert STRONG not in repr(settings)


def test_load_settings_error_never_leaks_values(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GR_ENV", "production")
    monkeypatch.setenv("GR_ENABLED_DEPENDENCIES", "s3")
    monkeypatch.setenv("GR_S3_ENDPOINT_URL", "http://s3.example")
    monkeypatch.setenv("GR_S3_ACCESS_KEY", "AKIAEXAMPLE")
    monkeypatch.setenv("GR_S3_SECRET_KEY", "hunter2")
    with pytest.raises(ConfigError) as excinfo:
        load_settings()
    assert "hunter2" not in str(excinfo.value)
    assert "GR_S3_SECRET_KEY" in str(excinfo.value)


def test_production_requires_kek_for_identity_and_secure_cookies() -> None:
    with pytest.raises(ValidationError) as excinfo:
        make(
            env="production",
            enabled_dependencies="postgres",
            database_url=f"postgresql+psycopg://app:{STRONG}@db:5432/ghostrelay",
            cookie_secure=False,
            oidc_issuer="http://idp.example",
        )
    message = str(excinfo.value)
    assert "GR_KEY_ENCRYPTION_KEY" in message
    assert "GR_COOKIE_SECURE" in message
    assert "GR_OIDC_ISSUER" in message


def test_kek_must_be_32_bytes_base64url() -> None:
    with pytest.raises(ValidationError, match="32 bytes"):
        make(key_encryption_key="c2hvcnQ")
    assert len(make(key_encryption_key="a" * 43).kek_bytes()) == 32


def test_cookie_security_defaults_by_profile() -> None:
    assert make().secure_cookies is False
    assert make(env="staging", key_encryption_key="a" * 43).secure_cookies is True


def test_repo_root_is_none_for_the_container_layout_and_found_in_a_checkout() -> None:
    from pathlib import Path

    from ghostrelay_api import config

    # Regression: in the Docker image the module is /app/src/ghostrelay_api/config.py, which has no fourth
    # parent. `parents[4]` raised IndexError at import, so the container could never start.
    assert config.find_repo_root(Path("/app/src/ghostrelay_api/config.py")) is None
    checkout = Path("/work/repo/services/api/src/ghostrelay_api/config.py")
    assert config.find_repo_root(checkout) == Path("/work/repo").resolve()


def test_env_files_are_empty_without_a_repo_root(monkeypatch: pytest.MonkeyPatch) -> None:
    from ghostrelay_api import config

    monkeypatch.setattr(config, "REPO_ROOT", None)
    assert config.env_files("production") == ()
