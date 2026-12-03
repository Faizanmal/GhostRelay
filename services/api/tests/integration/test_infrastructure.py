"""Integration tests. Need `pnpm infra:up` (all profiles) and GR_* variables from `.env`.

Run with: pnpm --filter @ghostrelay/api test:integration
"""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest
from psycopg import sql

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


@contextmanager
def _scratch_database(url: str) -> Iterator[str]:
    """A throwaway database on the same server, dropped afterwards.

    The downgrade to "base" drops every table, so it must never run against the configured database: on
    2026-12-03 it emptied a developer's working database (FINAL_KIROWEEN_ACCEPTANCE_REPORT.md, D-10).
    """
    name = f"gr_it_{uuid.uuid4().hex[:12]}"
    server = url.replace("postgresql+psycopg", "postgresql")
    with psycopg.connect(server, autocommit=True) as conn:
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    parts = urlsplit(url)
    try:
        yield urlunsplit(parts._replace(path=f"/{name}"))
    finally:
        with psycopg.connect(server, autocommit=True) as conn:
            conn.execute(
                sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(name))
            )


def test_migrations_upgrade_downgrade_upgrade_roundtrip(settings: Settings) -> None:
    _require(settings, Dependency.POSTGRES)
    with _scratch_database(_database_url(settings)) as url:
        _roundtrip(url)


def _roundtrip(url: str) -> None:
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
    assert {"hub_event_mirror", "kb_chunks", "kb_documents", "alembic_version"} <= tables
    assert extension is not None


def test_pgvector_roundtrip(settings: Settings) -> None:
    _require(settings, Dependency.POSTGRES)
    migrate.upgrade(_database_url(settings))
    conninfo = _database_url(settings).replace("postgresql+psycopg", "postgresql")
    with psycopg.connect(conninfo) as conn:
        row = conn.execute("SELECT '[1,2,3]'::vector <-> '[1,2,4]'::vector").fetchone()
    assert row is not None
    assert abs(float(row[0]) - 1.0) < 1e-6


def test_all_enabled_dependencies_are_ready_after_init(settings: Settings) -> None:
    if not settings.enabled_dependencies:
        pytest.skip("no dependencies enabled")
    if Dependency.POSTGRES in settings.enabled_dependencies:
        migrate.upgrade(_database_url(settings))

    async def init_and_probe() -> list[Any]:
        await init_infrastructure(settings)
        return list(await check_dependencies(settings))

    # psycopg async and aiomqtt need add_reader/add_writer, which Windows' ProactorEventLoop lacks; the server
    # runs on a SelectorEventLoop there for the same reason (cli.py).
    loop_factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    statuses = asyncio.run(init_and_probe(), loop_factory=loop_factory)
    enabled = {s.name: s for s in statuses if s.state is not DependencyState.DISABLED}
    assert set(enabled) == {d.value for d in settings.enabled_dependencies}
    failing = {name: s.detail for name, s in enabled.items() if s.state is not DependencyState.UP}
    assert not failing, failing


def test_environment_marks_test_or_local_profile() -> None:
    assert os.environ.get("GR_ENV", "local") in {"local", "test", "ci"}
