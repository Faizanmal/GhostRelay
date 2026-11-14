"""Dependency probes used by /ready. Each probe is bounded by a timeout and never raises."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING

import aiomqtt
import boto3
import nats
import psycopg
import redis.asyncio as redis_asyncio
from botocore.config import Config as BotoConfig
from botocore.exceptions import BotoCoreError, ClientError

from ghostrelay_api.config import Dependency
from ghostrelay_api.schemas import CapabilityStatus, DependencyState, DependencyStatus

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings

Probe = Callable[["Settings"], Awaitable[DependencyStatus]]


def _status(
    name: Dependency,
    state: DependencyState,
    started: float,
    detail: str | None = None,
    capability: CapabilityStatus = CapabilityStatus.REAL,
) -> DependencyStatus:
    return DependencyStatus(
        name=name.value,
        state=state,
        capability=capability,
        latency_ms=round((time.perf_counter() - started) * 1000, 2),
        detail=detail,
    )


def _failure(name: Dependency, started: float, exc: BaseException) -> DependencyStatus:
    # Only the exception type is reported. Messages can contain hostnames or credentials.
    return _status(name, DependencyState.DOWN, started, f"{type(exc).__name__}")


def migration_head() -> str | None:
    """Alembic head revision of the packaged migrations."""
    from alembic.script import ScriptDirectory

    from ghostrelay_api.db.migrate import alembic_config

    return ScriptDirectory.from_config(alembic_config()).get_current_head()


async def probe_postgres(settings: Settings) -> DependencyStatus:
    started = time.perf_counter()
    assert settings.database_url is not None  # noqa: S101 - guaranteed by config validation
    conninfo = settings.database_url.get_secret_value().replace("postgresql+psycopg", "postgresql")
    try:
        async with await psycopg.AsyncConnection.connect(
            conninfo, connect_timeout=int(settings.probe_timeout_seconds) or 1
        ) as conn:
            await conn.execute("SELECT 1")
            cur = await conn.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
            vector = await cur.fetchone()
            try:
                cur = await conn.execute("SELECT version_num FROM alembic_version")
                row = await cur.fetchone()
                current = None if row is None else str(row[0])
            except psycopg.errors.UndefinedTable:
                current = None
    except (psycopg.Error, OSError, TimeoutError) as exc:
        return _failure(Dependency.POSTGRES, started, exc)
    head = migration_head()
    if vector is None:
        return _status(Dependency.POSTGRES, DependencyState.DOWN, started, "pgvector missing")
    if current != head:
        return _status(
            Dependency.POSTGRES,
            DependencyState.DOWN,
            started,
            f"migrations pending (current={current}, head={head}); run `pnpm db:migrate`",
        )
    return _status(Dependency.POSTGRES, DependencyState.UP, started, f"pgvector {vector[0]}")


async def probe_redis(settings: Settings) -> DependencyStatus:
    started = time.perf_counter()
    assert settings.redis_url is not None  # noqa: S101
    client = redis_asyncio.from_url(
        settings.redis_url.get_secret_value(),
        socket_connect_timeout=settings.probe_timeout_seconds,
        socket_timeout=settings.probe_timeout_seconds,
    )
    try:
        await client.ping()
    except (redis_asyncio.RedisError, OSError, TimeoutError) as exc:
        return _failure(Dependency.REDIS, started, exc)
    finally:
        await client.aclose()
    return _status(Dependency.REDIS, DependencyState.UP, started)


async def probe_nats(settings: Settings) -> DependencyStatus:
    started = time.perf_counter()
    assert settings.nats_url is not None  # noqa: S101
    password = None if settings.nats_password is None else settings.nats_password.get_secret_value()
    try:
        nc = await nats.connect(
            settings.nats_url,
            user=settings.nats_user,
            password=password,
            connect_timeout=settings.probe_timeout_seconds,
            allow_reconnect=False,
            max_reconnect_attempts=0,
        )
    except (nats.errors.Error, OSError, TimeoutError) as exc:
        return _failure(Dependency.NATS, started, exc)
    try:
        js = nc.jetstream()
        try:
            await js.stream_info(settings.nats_stream)
        except nats.js.errors.NotFoundError:
            return _status(
                Dependency.NATS,
                DependencyState.DOWN,
                started,
                f"stream {settings.nats_stream} missing; run `pnpm infra:init`",
            )
        except (nats.errors.Error, nats.js.errors.Error) as exc:
            return _failure(Dependency.NATS, started, exc)
    finally:
        await nc.close()
    return _status(Dependency.NATS, DependencyState.UP, started, f"stream {settings.nats_stream}")


async def probe_mqtt(settings: Settings) -> DependencyStatus:
    started = time.perf_counter()
    assert settings.mqtt_host is not None  # noqa: S101
    password = None if settings.mqtt_password is None else settings.mqtt_password.get_secret_value()
    try:
        async with asyncio.timeout(settings.probe_timeout_seconds):
            async with aiomqtt.Client(
                hostname=settings.mqtt_host,
                port=settings.mqtt_port,
                username=settings.mqtt_user,
                password=password,
                timeout=settings.probe_timeout_seconds,
            ):
                pass
    except (aiomqtt.MqttError, OSError, TimeoutError) as exc:
        return _failure(Dependency.MQTT, started, exc)
    return _status(Dependency.MQTT, DependencyState.UP, started)


def _head_bucket(settings: Settings) -> None:
    assert settings.s3_secret_key is not None  # noqa: S101
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key.get_secret_value(),
        config=BotoConfig(
            connect_timeout=settings.probe_timeout_seconds,
            read_timeout=settings.probe_timeout_seconds,
            retries={"max_attempts": 1},
            s3={"addressing_style": "path"},
        ),
    )
    client.head_bucket(Bucket=settings.s3_bucket)


async def probe_s3(settings: Settings) -> DependencyStatus:
    started = time.perf_counter()
    try:
        await asyncio.wait_for(
            asyncio.to_thread(_head_bucket, settings), timeout=settings.probe_timeout_seconds + 1
        )
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "ClientError")
        hint = "; run `pnpm infra:init`" if code in {"404", "NoSuchBucket"} else ""
        return _status(Dependency.S3, DependencyState.DOWN, started, f"{code}{hint}")
    except (BotoCoreError, OSError, TimeoutError) as exc:
        return _failure(Dependency.S3, started, exc)
    return _status(Dependency.S3, DependencyState.UP, started, f"bucket {settings.s3_bucket}")


PROBES: dict[Dependency, Probe] = {
    Dependency.POSTGRES: probe_postgres,
    Dependency.REDIS: probe_redis,
    Dependency.NATS: probe_nats,
    Dependency.MQTT: probe_mqtt,
    Dependency.S3: probe_s3,
}


async def check_dependencies(
    settings: Settings, probes: dict[Dependency, Probe] | None = None
) -> list[DependencyStatus]:
    """Probe enabled dependencies concurrently. Disabled ones are reported, never contacted."""
    active = PROBES if probes is None else probes
    results: list[DependencyStatus] = []
    enabled = [dep for dep in Dependency if dep in settings.enabled_dependencies]
    outcomes = await asyncio.gather(*(active[dep](settings) for dep in enabled))
    by_name = {status.name: status for status in outcomes}
    for dep in Dependency:
        results.append(
            by_name.get(dep.value)
            or DependencyStatus(
                name=dep.value,
                state=DependencyState.DISABLED,
                capability=CapabilityStatus.UNIMPLEMENTED,
                detail="not enabled for this run (GR_ENABLED_DEPENDENCIES)",
            )
        )
    return results
