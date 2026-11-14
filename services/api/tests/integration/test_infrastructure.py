"""Integration tests. Need `pnpm infra:up` (all profiles) and GR_* variables from `.env`.

Run with: pnpm --filter @ghostrelay/api test:integration
"""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

import psycopg
import pytest

from ghostrelay_api.config import Dependency, load_settings
from ghostrelay_api.db import migrate
from ghostrelay_api.infra_init import init_infrastructure
from ghostrelay_api.probes import check_dependencies
from ghostrelay_api.schemas import DependencyState

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings

pytestmark = pytest.mark.integration


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Settings:
    # The autouse fixture clears GR_*; integration tests re-read the real environment/.env.
    return load_settings()


def _require(settings: Settings, dependency: Dependency) -> None:
    if dependency not in settings.enabled_dependencies:
        pytest.skip(f"{dependency.value} not enabled (set GR_ENABLED_DEPENDENCIES)")


def _database_url(settings: Settings) -> str:
    assert settings.database_url is not None
    return settings.database_url.get_secret_value()


def test_migrations_upgrade_downgrade_upgrade_roundtrip(settings: Settings) -> None:
    _require(settings, Dependency.POSTGRES)
    url = _database_url(settings)
    migrate.upgrade(url)
    migrate.downgrade(url, "base")
    migrate.upgrade(url)
    conninfo = url.replace("postgresql+psycopg", "postgresql")
    with psycopg.connect(conninfo) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
            )
        }
        extension = conn.execute("SELECT 1 FROM pg_extension WHERE extname = 'vector'").fetchone()
    assert {"hub_event_mirror", "kb_chunks", "alembic_version"} <= tables
    assert extension is not None


def test_pgvector_roundtrip(settings: Settings) -> None:
    _require(settings, Dependency.POSTGRES)
    migrate.upgrade(_database_url(settings))
    conninfo = _database_url(settings).replace("postgresql+psycopg", "postgresql")
    with psycopg.connect(conninfo) as conn:
        conn.execute("DELETE FROM kb_chunks WHERE source_ref = 'it:pgvector'")
        conn.execute(
            "INSERT INTO kb_chunks (source_ref, source_hash, ordinal, text, embed_model, embedding) "
            "VALUES ('it:pgvector', %s, 0, 'hello', 'test', %s::vector)",
            (b"\x00" * 32, "[1,2,3]"),
        )
        row = conn.execute(
            "SELECT embedding <-> '[1,2,4]'::vector FROM kb_chunks WHERE source_ref = 'it:pgvector'"
        ).fetchone()
        conn.execute("DELETE FROM kb_chunks WHERE source_ref = 'it:pgvector'")
    assert row is not None
    assert abs(float(row[0]) - 1.0) < 1e-6


async def test_all_enabled_dependencies_are_ready_after_init(settings: Settings) -> None:
    if not settings.enabled_dependencies:
        pytest.skip("no dependencies enabled")
    if Dependency.POSTGRES in settings.enabled_dependencies:
        migrate.upgrade(_database_url(settings))
    await init_infrastructure(settings)
    statuses = await check_dependencies(settings)
    enabled = {s.name: s for s in statuses if s.state is not DependencyState.DISABLED}
    assert set(enabled) == {d.value for d in settings.enabled_dependencies}
    failing = {name: s.detail for name, s in enabled.items() if s.state is not DependencyState.UP}
    assert not failing, failing


def test_environment_marks_test_or_local_profile() -> None:
    assert os.environ.get("GR_ENV", "local") in {"local", "test", "ci"}
