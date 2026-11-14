"""Idempotent initialization of infrastructure objects the API expects (buckets, streams)."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

import boto3
import nats
from botocore.config import Config as BotoConfig
from botocore.exceptions import ClientError
from nats.js.api import RetentionPolicy, StorageType, StreamConfig
from nats.js.errors import NotFoundError

from ghostrelay_api.config import Dependency
from ghostrelay_api.logs import get_logger

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings

log = get_logger("ghostrelay_api.infra_init")


def ensure_bucket(settings: Settings) -> str:
    assert settings.s3_secret_key is not None  # noqa: S101
    client = boto3.client(
        "s3",
        endpoint_url=settings.s3_endpoint_url,
        region_name=settings.s3_region,
        aws_access_key_id=settings.s3_access_key,
        aws_secret_access_key=settings.s3_secret_key.get_secret_value(),
        config=BotoConfig(s3={"addressing_style": "path"}, retries={"max_attempts": 3}),
    )
    try:
        client.head_bucket(Bucket=settings.s3_bucket)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") not in {"404", "NoSuchBucket"}:
            raise
        client.create_bucket(Bucket=settings.s3_bucket)
        return "created"
    return "exists"


async def ensure_stream(settings: Settings) -> str:
    assert settings.nats_url is not None  # noqa: S101
    password = None if settings.nats_password is None else settings.nats_password.get_secret_value()
    nc = await nats.connect(settings.nats_url, user=settings.nats_user, password=password)
    try:
        js = nc.jetstream()
        config = StreamConfig(
            name=settings.nats_stream,
            subjects=settings.nats_subjects,
            retention=RetentionPolicy.LIMITS,
            storage=StorageType.FILE,
            max_age=7 * 24 * 3600,
            duplicate_window=120,
        )
        try:
            await js.stream_info(settings.nats_stream)
        except NotFoundError:
            await js.add_stream(config)
            return "created"
        await js.update_stream(config)
        return "exists"
    finally:
        await nc.close()


async def init_infrastructure(settings: Settings) -> dict[str, str]:
    """Create what is missing for the enabled dependencies. Safe to run repeatedly."""
    results: dict[str, str] = {}
    if Dependency.S3 in settings.enabled_dependencies:
        results["s3"] = await asyncio.to_thread(ensure_bucket, settings)
    if Dependency.NATS in settings.enabled_dependencies:
        results["nats"] = await ensure_stream(settings)
    for name, outcome in results.items():
        log.info("infra_initialized", dependency=name, outcome=outcome)
    return results
