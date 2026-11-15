"""Tenant-scoped database transactions.

Every request runs in one transaction as the non-superuser role `ghostrelay_app` with RLS context
(`app.user_id`, `app.workspace_id`) set via `set_config(..., is_local => true)`. Context changes only
through `Tx.enter_workspace` after the caller's membership was checked, or for a workspace the
caller is creating or joining by invitation (ADR 0020).
"""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy import create_engine, text

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

    from sqlalchemy import Connection, Engine, Row

APP_ROLE = "ghostrelay_app"


def make_engine(url: str, *, single_backend: bool = False) -> Engine:
    """`single_backend=True` is for PGlite (test harness only): every client connection shares one
    PostgreSQL backend, so the pool is limited to one connection (transactions never interleave)
    and psycopg server-side prepared statements are disabled."""
    if single_backend:
        return create_engine(
            url,
            pool_pre_ping=True,
            pool_size=1,
            max_overflow=0,
            pool_timeout=120,
            connect_args={"prepare_threshold": None},
        )
    return create_engine(url, pool_pre_ping=True, pool_size=5, max_overflow=5)


@dataclass
class Tx:
    conn: Connection
    user_id: uuid.UUID | None = None
    workspace_id: uuid.UUID | None = None

    def set_user(self, user_id: uuid.UUID | None) -> None:
        self.user_id = user_id
        self.conn.execute(
            text("SELECT set_config('app.user_id', :v, true)"),
            {"v": "" if user_id is None else str(user_id)},
        )

    def enter_workspace(self, workspace_id: uuid.UUID | None) -> None:
        self.workspace_id = workspace_id
        self.conn.execute(
            text("SELECT set_config('app.workspace_id', :v, true)"),
            {"v": "" if workspace_id is None else str(workspace_id)},
        )

    def all(self, sql: str, params: Mapping[str, Any] | None = None) -> list[Row[Any]]:
        return list(self.conn.execute(text(sql), dict(params or {})))

    def one(self, sql: str, params: Mapping[str, Any] | None = None) -> Row[Any] | None:
        return self.conn.execute(text(sql), dict(params or {})).first()

    def scalar(self, sql: str, params: Mapping[str, Any] | None = None) -> Any:
        return self.conn.execute(text(sql), dict(params or {})).scalar()

    def run(self, sql: str, params: Mapping[str, Any] | None = None) -> int:
        return int(self.conn.execute(text(sql), dict(params or {})).rowcount)


@contextmanager
def transaction(engine: Engine) -> Iterator[Tx]:
    """Open a transaction as the RLS-restricted app role with empty tenant context."""
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {APP_ROLE}"))
        tx = Tx(conn)
        tx.set_user(None)
        tx.enter_workspace(None)
        yield tx
