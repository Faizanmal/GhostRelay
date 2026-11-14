from __future__ import annotations

import json
from typing import TYPE_CHECKING

import httpx
import pytest

from ghostrelay_api import __version__
from ghostrelay_api.app import create_app
from ghostrelay_api.config import Dependency, Settings
from ghostrelay_api.schemas import CapabilityStatus, DependencyState, DependencyStatus

if TYPE_CHECKING:
    from collections.abc import AsyncIterator

    from ghostrelay_api.probes import Probe


def settings_with(**overrides: object) -> Settings:
    return Settings(_env_file=None, **overrides)  # type: ignore[arg-type]


def fake_probe(state: DependencyState, name: Dependency) -> Probe:
    async def probe(_: Settings) -> DependencyStatus:
        return DependencyStatus(
            name=name.value, state=state, capability=CapabilityStatus.REAL, detail="fake"
        )

    return probe


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(settings_with(log_format="console"))
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
        yield http


async def test_health_is_live_without_dependencies(client: httpx.AsyncClient) -> None:
    response = await client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "service": "ghostrelay-api", "version": __version__}


async def test_ready_with_no_enabled_dependencies_reports_all_disabled(
    client: httpx.AsyncClient,
) -> None:
    response = await client.get("/ready")
    body = response.json()
    assert response.status_code == 200
    assert body["status"] == "ready"
    assert {d["name"]: d["state"] for d in body["dependencies"]} == {
        "postgres": "disabled",
        "redis": "disabled",
        "nats": "disabled",
        "mqtt": "disabled",
        "s3": "disabled",
    }


async def test_ready_returns_503_when_an_enabled_dependency_is_down() -> None:
    settings = settings_with(
        enabled_dependencies="redis", redis_url="redis://localhost:6379/0", log_format="console"
    )
    app = create_app(
        settings, probes={Dependency.REDIS: fake_probe(DependencyState.DOWN, Dependency.REDIS)}
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t"
    ) as http:
        response = await http.get("/ready")
    body = response.json()
    assert response.status_code == 503
    assert body["status"] == "not_ready"
    redis = next(d for d in body["dependencies"] if d["name"] == "redis")
    assert redis["state"] == "down"


async def test_ready_returns_200_when_enabled_dependencies_are_up() -> None:
    settings = settings_with(
        enabled_dependencies="redis", redis_url="redis://localhost:6379/0", log_format="console"
    )
    app = create_app(
        settings, probes={Dependency.REDIS: fake_probe(DependencyState.UP, Dependency.REDIS)}
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://t"
    ) as http:
        response = await http.get("/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"


async def test_info_exposes_no_secrets(client: httpx.AsyncClient) -> None:
    body = (await client.get("/v1/info")).json()
    assert body["capability"] == "EXPERIMENTAL"
    assert "enabledDependencies" in body
    assert "password" not in json.dumps(body).lower()


async def test_request_id_is_echoed_or_generated(client: httpx.AsyncClient) -> None:
    echoed = await client.get("/health", headers={"x-request-id": "abc123"})
    assert echoed.headers["x-request-id"] == "abc123"
    generated = await client.get("/health")
    assert len(generated.headers["x-request-id"]) == 32


async def test_unknown_route_is_404(client: httpx.AsyncClient) -> None:
    assert (await client.get("/nope")).status_code == 404


async def test_openapi_documents_the_contract(client: httpx.AsyncClient) -> None:
    spec = (await client.get("/openapi.json")).json()
    assert {"/health", "/ready", "/v1/info"} <= set(spec["paths"])
    assert spec["paths"]["/ready"]["get"]["operationId"] == "getReadiness"
