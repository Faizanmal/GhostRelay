"""Fixtures for identity tests against a real PostgreSQL.

Database: `GR_TEST_DATABASE_URL` if set (CI uses PostgreSQL 18), otherwise an in-process PGlite
(PostgreSQL 17.5 compiled to WebAssembly, via pytest-pglite). Migrations run once per session.
Tests isolate data by using unique emails and slugs, never by truncating (audit_events is append-only).
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from ghostrelay_api.app import create_app
from ghostrelay_api.config import Settings
from ghostrelay_api.db import migrate
from ghostrelay_api.identity import crypto
from ghostrelay_api.identity.db import make_engine
from ghostrelay_api.identity.devices import request_signing_string

KEK = crypto.b64u(b"k" * 32)
PASSWORD = "correct horse battery staple"


@pytest.fixture(scope="session")
def database_url() -> Iterator[str]:
    configured = os.environ.get("GR_TEST_DATABASE_URL")
    if configured:
        migrate.upgrade(configured)
        yield configured
        return
    from pytest_pglite import PGliteConfig, PGliteServer

    config = PGliteConfig(tcp=True, unix_socket=False, template_cache=False)
    with PGliteServer(config) as server:
        url = server.dsn.replace("postgresql://", "postgresql+psycopg://", 1)
        migrate.upgrade(url)
        yield url


@pytest.fixture(scope="session")
def engine(database_url: str) -> Iterator[Engine]:
    eng = make_engine(database_url, single_backend="GR_TEST_DATABASE_URL" not in os.environ)
    yield eng
    eng.dispose()


@dataclass
class FakeClock:
    now: datetime = field(default_factory=lambda: datetime.now(UTC).replace(microsecond=0))

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **kwargs: float) -> None:
        self.now += timedelta(**kwargs)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


def make_settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "env": "test",
        "key_encryption_key": KEK,
        "log_format": "console",
        "log_level": "WARNING",
    }
    return Settings(_env_file=None, **(base | overrides))


@pytest.fixture
def settings() -> Settings:
    return make_settings()


@pytest.fixture
def app_factory(engine: Engine, clock: FakeClock) -> Any:
    def factory(settings: Settings | None = None, **state: Any) -> TestClient:
        app = create_app(settings or make_settings(), engine=engine, clock=clock)
        for key, value in state.items():
            setattr(app.state, key, value)
        return TestClient(app, base_url="http://testserver")

    return factory


@pytest.fixture
def client(app_factory: Any) -> TestClient:
    client: TestClient = app_factory()
    return client


def unique(prefix: str = "u") -> str:
    return f"{prefix}{uuid.uuid4().hex[:10]}"


@dataclass
class User:
    client: TestClient
    email: str
    user_id: str
    csrf: str

    def call(self, method: str, path: str, json: Any = None, *, csrf: bool = True) -> Any:
        headers = {"x-gr-csrf": self.csrf} if csrf else {}
        return self.client.request(method, path, json=json, headers=headers)


def signup(app_factory: Any, email: str | None = None, name: str = "Test User") -> User:
    client: TestClient = app_factory()
    email = email or f"{unique()}@example.org"
    response = client.post(
        "/v1/auth/signup", json={"email": email, "password": PASSWORD, "display_name": name}
    )
    assert response.status_code == 201, response.text
    body = response.json()
    return User(client, email, body["user_id"], body["csrf_token"])


def create_workspace(user: User, slug: str | None = None) -> str:
    response = user.call(
        "POST", "/v1/workspaces", {"name": "Acme Ops", "slug": slug or unique("ws-")}
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


@dataclass
class Device:
    private_key: bytes
    public_key: bytes
    device_id: str | None = None
    workspace_id: str | None = None

    @classmethod
    def new(cls) -> Device:
        private, public = crypto.generate_signing_key()
        return cls(private, public)

    def sign_enrollment(self, message_b64: str) -> str:
        message = crypto.b64u_decode(message_b64)
        # `message` already carries the TAG_ENROLL domain tag.
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

        return crypto.b64u(Ed25519PrivateKey.from_private_bytes(self.private_key).sign(message))

    def headers(
        self,
        method: str,
        path: str,
        body: bytes,
        *,
        ts: int,
        nonce: str | None = None,
        key: bytes | None = None,
    ) -> dict[str, str]:
        assert self.device_id is not None
        nonce = nonce or crypto.random_token(16)
        message = request_signing_string(method, path, body, str(ts), nonce, self.device_id)
        signature = crypto.sign(key or self.private_key, b"", message)
        return {
            "x-gr-device": self.device_id,
            "x-gr-timestamp": str(ts),
            "x-gr-nonce": nonce,
            "x-gr-signature": crypto.b64u(signature),
            "content-type": "application/json",
        }


def enroll(user: User, workspace_id: str, device: Device | None = None) -> Device:
    device = device or Device.new()
    start = user.call(
        "POST",
        f"/v1/workspaces/{workspace_id}/devices/enrollments",
        {
            "public_key": crypto.b64u(device.public_key),
            "name": "Field tablet",
            "platform": "pytest",
            "key_storage": "software",
        },
    )
    assert start.status_code == 201, start.text
    data = start.json()
    done = user.call(
        "POST",
        f"/v1/workspaces/{workspace_id}/devices/enrollments/{data['enrollment_id']}/complete",
        {"signature": device.sign_enrollment(data["message"])},
    )
    assert done.status_code == 200, done.text
    device.device_id = done.json()["device_id"]
    device.workspace_id = workspace_id
    return device


def invite_and_join(
    owner: User,
    workspace_id: str,
    app_factory: Any,
    role: str = "viewer",
    resource_id: str | None = None,
) -> User:
    member = signup(app_factory)
    response = owner.call(
        "POST",
        f"/v1/workspaces/{workspace_id}/invitations",
        {"email": member.email, "role": role, "resource_id": resource_id},
    )
    assert response.status_code == 201, response.text
    accepted = member.call("POST", f"/v1/invitations/{response.json()['token']}/accept")
    assert accepted.status_code == 200, accepted.text
    return member
