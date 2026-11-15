"""Tenant isolation at the object storage and synchronization boundaries (no database needed)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator

import boto3
import pytest
from moto import mock_aws

from ghostrelay_api.tenancy.storage import TenantObjectStore, TenantStorageError
from ghostrelay_api.tenancy.sync import (
    SyncScopeError,
    check_subject,
    nats_permissions,
    workspace_subject,
)

WS_A = uuid.UUID("11111111-1111-4111-8111-111111111111")
WS_B = uuid.UUID("22222222-2222-4222-8222-222222222222")
DEV = "33333333-3333-4333-8333-333333333333"
DIGEST = "a" * 64


@pytest.fixture
def stores() -> Iterator[tuple[TenantObjectStore, TenantObjectStore]]:
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1")
        client.create_bucket(Bucket="blobs")
        yield TenantObjectStore(client, "blobs", WS_A), TenantObjectStore(client, "blobs", WS_B)


def test_keys_are_prefixed_by_workspace(
    stores: tuple[TenantObjectStore, TenantObjectStore],
) -> None:
    a, _ = stores
    assert a.put("attachments", "photo.jpg", b"x") == f"ws/{WS_A}/attachments/photo.jpg"
    assert a.content_key("evidence", DIGEST) == f"ws/{WS_A}/evidence/{DIGEST}"


def test_cross_tenant_reads_and_listings_are_impossible(
    stores: tuple[TenantObjectStore, TenantObjectStore],
) -> None:
    a, b = stores
    key = a.put("attachments", "secret.pdf", b"tenant a data")
    with pytest.raises(TenantStorageError):
        b.get(key)
    with pytest.raises(TenantStorageError):
        b.presign_get(key)
    assert b.list("attachments") == []
    assert a.get(key) == b"tenant a data"


@pytest.mark.parametrize(
    "name",
    ["../x", "..", "a/b", "", ".hidden", f"ws/{WS_B}/attachments/x", "x" * 300],
)
def test_names_cannot_escape_the_prefix(
    stores: tuple[TenantObjectStore, TenantObjectStore], name: str
) -> None:
    a, _ = stores
    with pytest.raises(TenantStorageError):
        a.key_for("attachments", name)


def test_traversal_in_stored_references_is_rejected(
    stores: tuple[TenantObjectStore, TenantObjectStore],
) -> None:
    a, _ = stores
    for key in (
        f"ws/{WS_A}/attachments/../../ws/{WS_B}/x",
        f"ws/{WS_A}//attachments/x",
        f"ws/{WS_A}/unknown/x",
    ):
        with pytest.raises(TenantStorageError):
            a.own_key(key)
    with pytest.raises(TenantStorageError):
        a.content_key("attachments", "NOT-A-DIGEST")


def test_presigned_urls_point_into_own_prefix(
    stores: tuple[TenantObjectStore, TenantObjectStore],
) -> None:
    a, _ = stores
    assert f"ws/{WS_A}/attachments/{DIGEST}" in a.presign_put("attachments", DIGEST)


def _grant(ws: uuid.UUID = WS_A, caps: list[str] | None = None) -> dict[str, object]:
    return {
        "iss": str(ws),
        "dev": DEV,
        "caps": caps if caps is not None else ["sync:replicate"],
        "exp": 2_000_000_000,
    }


def test_sync_subjects_are_tenant_scoped() -> None:
    assert workspace_subject(str(WS_A), "events", "tasks") == f"gr.ws.{WS_A}.events.tasks"
    with pytest.raises(SyncScopeError):
        workspace_subject(str(WS_A), "events", ">")
    with pytest.raises(SyncScopeError):
        workspace_subject("not-a-uuid", "events")


def test_check_subject_enforces_workspace_device_and_capability() -> None:
    check_subject(_grant(), f"gr.ws.{WS_A}.events.tasks", publish=True)
    check_subject(_grant(), f"gr.ws.{WS_A}.devices.{DEV}.inbox", publish=False)
    for subject in (
        f"gr.ws.{WS_B}.events.tasks",
        f"gr.ws.{WS_A}.events.>",
        f"gr.ws.{WS_A}.admin.x",
        f"gr.ws.{WS_A}.devices.44444444-4444-4444-8444-444444444444.inbox",
        "gr.events.tasks",
    ):
        with pytest.raises(SyncScopeError):
            check_subject(_grant(), subject, publish=True)
    with pytest.raises(SyncScopeError):
        check_subject(_grant(caps=["tasks:read"]), f"gr.ws.{WS_A}.events.tasks", publish=False)


def test_nats_permissions_are_derived_from_the_grant() -> None:
    perms = nats_permissions(_grant())
    assert perms["publish"]["allow"] == [f"gr.ws.{WS_A}.events.>", f"gr.ws.{WS_A}.devices.{DEV}.>"]
    assert all(str(WS_B) not in s for s in perms["subscribe"]["allow"])
    assert nats_permissions(_grant(caps=[]))["publish"] == {"deny": [">"]}
