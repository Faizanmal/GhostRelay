"""Fixtures for Knowledge Hub tests. Database fixtures are shared with the identity tests."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest

from tests.identity.conftest import (  # noqa: F401 - pytest discovers re-exported fixtures
    FakeClock,
    User,
    app_factory,
    clock,
    create_workspace,
    database_url,
    engine,
    invite_and_join,
    make_settings,
    signup,
)

__all__ = [
    "FakeClock",
    "Scenario",
    "User",
    "invite_and_join",
    "make_settings",
    "process",
    "search",
    "upload",
]

ASSETS_DIR = "datasets/knowledge-eval"


@dataclass
class Scenario:
    """A workspace with two sites and users of differing authority."""

    ws: str
    owner: User
    site_a: str
    site_b: str
    viewer: User  # kb:read, workspace wide, general documents only
    auditor: User  # kb:read + kb:read_restricted, workspace wide
    scoped_a: User  # viewer scoped to site A
    scoped_b: User  # viewer scoped to site B
    outsider: User  # member of another workspace only
    app_factory: Callable[..., Any]

    def path(self, suffix: str = "") -> str:
        return f"/v1/workspaces/{self.ws}/knowledge{suffix}"


@pytest.fixture
def kb_settings() -> Any:
    return make_settings(kb_auto_process=False)


@pytest.fixture
def kb_app_factory(app_factory: Any, kb_settings: Any) -> Callable[..., Any]:  # noqa: F811
    def factory(settings: Any = None, **state: Any) -> Any:
        return app_factory(settings or kb_settings, **state)

    return factory


def make_scenario(kb_app_factory: Callable[..., Any]) -> Scenario:
    owner = signup(kb_app_factory)
    ws = create_workspace(owner)
    site_a = _site(owner, ws, "Site A")
    site_b = _site(owner, ws, "Site B")
    return Scenario(
        ws=ws,
        owner=owner,
        site_a=site_a,
        site_b=site_b,
        viewer=invite_and_join(owner, ws, kb_app_factory, "viewer"),
        auditor=invite_and_join(owner, ws, kb_app_factory, "auditor"),
        scoped_a=invite_and_join(owner, ws, kb_app_factory, "viewer", site_a),
        scoped_b=invite_and_join(owner, ws, kb_app_factory, "viewer", site_b),
        outsider=_other_member(kb_app_factory),
        app_factory=kb_app_factory,
    )


def _site(owner: User, ws: str, name: str) -> str:
    response = owner.call("POST", f"/v1/workspaces/{ws}/resources", {"type": "site", "name": name})
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def _other_member(kb_app_factory: Callable[..., Any]) -> User:
    other = signup(kb_app_factory)
    create_workspace(other)
    return other


@pytest.fixture
def scenario(kb_app_factory: Callable[..., Any]) -> Scenario:
    return make_scenario(kb_app_factory)


def upload(
    sc: Scenario,
    user: User | None = None,
    *,
    text: str = "Pump P-900 seal interval is 1,234 hours.",
    title: str = "Test document",
    filename: str = "doc.md",
    **extra: Any,
) -> dict[str, Any]:
    body = {"title": title, "filename": filename, "content_text": text, **extra}
    response = (user or sc.owner).call("POST", sc.path("/documents"), body)
    assert response.status_code == 202, response.text
    data: dict[str, Any] = response.json()
    return data


def process(sc: Scenario) -> dict[str, Any]:
    response = sc.owner.call("POST", sc.path("/process"))
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    return data


def search(sc: Scenario, user: User, query: str, **extra: Any) -> dict[str, Any]:
    response = user.call("POST", sc.path("/search"), {"query": query, **extra})
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    return data
