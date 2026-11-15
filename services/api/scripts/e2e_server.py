"""Hub API for Playwright journeys: real PostgreSQL semantics without Docker.

Database: `GR_TEST_DATABASE_URL` if set (CI), otherwise an in-process PGlite (PostgreSQL 17.5 in
WebAssembly, dev dependency `pytest-pglite`). Migrations run on start. The engine is injected
directly, so `GR_ENABLED_DEPENDENCIES` stays empty and /ready reports every dependency disabled.
A fresh random key-encryption key is generated per run; nothing here is suitable for production.

Usage: uv run python scripts/e2e_server.py   (port from GR_PORT, default 8100)
"""

from __future__ import annotations

import base64
import os
import secrets
from contextlib import ExitStack

import uvicorn

from ghostrelay_api.app import create_app
from ghostrelay_api.config import Settings
from ghostrelay_api.db import migrate
from ghostrelay_api.identity.db import make_engine


def main() -> None:
    port = int(os.environ.get("GR_PORT", "8100"))
    with ExitStack() as stack:
        url = os.environ.get("GR_TEST_DATABASE_URL")
        pglite = not url
        if not url:
            from pytest_pglite import PGliteConfig, PGliteServer

            config = PGliteConfig(tcp=True, unix_socket=False, template_cache=False)
            server = stack.enter_context(PGliteServer(config))
            url = server.dsn.replace("postgresql://", "postgresql+psycopg://", 1)
        migrate.upgrade(url)
        engine = make_engine(url, single_backend=pglite)
        stack.callback(engine.dispose)
        settings = Settings(
            _env_file=None,
            env="test",
            port=port,
            enabled_dependencies="",
            log_format="json",
            key_encryption_key=base64.urlsafe_b64encode(secrets.token_bytes(32))
            .rstrip(b"=")
            .decode(),
        )
        app = create_app(settings, engine=engine)
        uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
