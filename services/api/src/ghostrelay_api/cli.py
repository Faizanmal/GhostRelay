"""Command line entry point: serve, migrate, downgrade, revision, init-infra, openapi, check-config."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from pathlib import Path

from ghostrelay_api.config import ConfigError, Dependency, load_settings
from ghostrelay_api.logs import configure_logging, get_logger


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ghostrelay-api")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("serve", help="run the API with uvicorn")
    sub.add_parser("migrate", help="apply database migrations (alembic upgrade head)")
    down = sub.add_parser("downgrade", help="roll back migrations")
    down.add_argument("revision", nargs="?", default="-1")
    rev = sub.add_parser("revision", help="autogenerate a new migration")
    rev.add_argument("-m", "--message", required=True)
    sub.add_parser("init-infra", help="create S3 bucket and NATS stream if missing")
    openapi = sub.add_parser("openapi", help="write the OpenAPI document")
    openapi.add_argument("output", type=Path)
    worker = sub.add_parser("kb-worker", help="run the Knowledge Hub ingestion worker")
    worker.add_argument("--once", action="store_true", help="process the queue once and exit")
    worker.add_argument("--interval", type=float, default=5.0, help="seconds between idle polls")
    sub.add_parser("check-config", help="validate configuration and print a non-secret summary")
    return parser


def _require_database(settings_database_url: object) -> str:
    from pydantic import SecretStr

    if not isinstance(settings_database_url, SecretStr):
        msg = "GR_DATABASE_URL is required for this command"
        raise ConfigError(msg)
    return settings_database_url.get_secret_value()


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    try:
        settings = load_settings()
    except ConfigError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    # CLI commands print machine-readable output on stdout, so logs go to stderr here.
    configure_logging(settings, sys.stderr)
    log = get_logger("ghostrelay_api.cli")

    if args.command == "check-config":
        sys.stdout.write(json.dumps(settings.public_summary(), indent=2) + "\n")
        return 0
    if args.command == "serve":
        import uvicorn

        config = uvicorn.Config(
            "ghostrelay_api.main:app",
            host=settings.host,
            port=settings.port,
            log_config=None,
            access_log=False,
        )
        # psycopg's async connection and aiomqtt need add_reader/add_writer, which the
        # Windows default ProactorEventLoop does not implement (probes failed with
        # InterfaceError and TimeoutError). Run the server on a SelectorEventLoop there.
        loop_factory = asyncio.SelectorEventLoop if sys.platform == "win32" else None
        asyncio.run(uvicorn.Server(config).serve(), loop_factory=loop_factory)
        return 0
    if args.command == "openapi":
        from ghostrelay_api.app import create_app

        document = create_app(settings).openapi()
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(document, indent=2, sort_keys=True) + "\n", encoding="utf-8"
        )
        return 0
    if args.command == "kb-worker":
        from ghostrelay_api.identity.db import make_engine
        from ghostrelay_api.knowledge.worker import run_worker

        url = _require_database(settings.database_url)
        return run_worker(settings, make_engine(url), once=args.once, interval=args.interval)
    if args.command == "init-infra":
        from ghostrelay_api.infra_init import init_infrastructure

        results = asyncio.run(init_infrastructure(settings))
        sys.stdout.write(json.dumps(results) + "\n")
        return 0

    from ghostrelay_api.db import migrate

    try:
        url = _require_database(settings.database_url)
    except ConfigError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    if Dependency.POSTGRES not in settings.enabled_dependencies:
        log.warning("postgres_not_in_enabled_dependencies", hint="set GR_ENABLED_DEPENDENCIES")
    if args.command == "migrate":
        migrate.upgrade(url)
    elif args.command == "downgrade":
        migrate.downgrade(url, args.revision)
    elif args.command == "revision":
        migrate.new_revision(url, args.message)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
