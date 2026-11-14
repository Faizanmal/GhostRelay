from __future__ import annotations

import os

import pytest


@pytest.fixture(autouse=True)
def _isolate_environment(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> None:
    """Unit tests must not depend on the developer's shell. Integration tests use the real env."""
    if request.node.get_closest_marker("integration") is None:
        for key in list(os.environ):
            if key.startswith("GR_"):
                monkeypatch.delenv(key, raising=False)
