"""Device enrollment (unauthorized, invalid proof, expired/replayed challenge) and signed requests."""

from __future__ import annotations

import json
from typing import Any

from ghostrelay_api.identity import crypto
from tests.identity.conftest import (
    Device,
    FakeClock,
    create_workspace,
    enroll,
    invite_and_join,
    signup,
)


def _start(user: Any, ws: str, device: Device) -> Any:
    return user.call(
        "POST",
        f"/v1/workspaces/{ws}/devices/enrollments",
        {
            "public_key": crypto.b64u(device.public_key),
            "name": "Laptop",
            "platform": "pytest",
            "key_storage": "software",
        },
    )


def test_owner_enrollment_is_trusted_and_shows_sas(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device = Device.new()
    start = _start(owner, ws, device).json()
    assert len(start["sas"]) == 6
    done = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/devices/enrollments/{start['enrollment_id']}/complete",
        {"signature": device.sign_enrollment(start["message"])},
    ).json()
    assert done["status"] == "trusted"
    listed = owner.client.get(f"/v1/workspaces/{ws}/devices").json()
    assert listed[0]["public_key"] == crypto.b64u(device.public_key)
    assert listed[0]["sas"] == start["sas"]


def test_member_without_enroll_permission_cannot_enroll(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    viewer = invite_and_join(owner, ws, app_factory, role="viewer")
    assert _start(viewer, ws, Device.new()).status_code == 403
    outsider = signup(app_factory)
    assert _start(outsider, ws, Device.new()).status_code == 404


def test_invalid_proof_of_possession_is_rejected_audited_and_burns_the_challenge(
    app_factory: Any,
) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device, impostor = Device.new(), Device.new()
    start = _start(owner, ws, device).json()
    path = f"/v1/workspaces/{ws}/devices/enrollments/{start['enrollment_id']}/complete"
    forged = owner.call("POST", path, {"signature": impostor.sign_enrollment(start["message"])})
    assert forged.status_code == 401
    retry = owner.call("POST", path, {"signature": device.sign_enrollment(start["message"])})
    assert retry.status_code == 410
    audit = owner.client.get(f"/v1/workspaces/{ws}/audit").json()
    assert any(
        e["action"] == "device.enrollment_rejected" and e["outcome"] == "denied" for e in audit
    )
    assert owner.client.get(f"/v1/workspaces/{ws}/devices").json() == []


def test_signature_over_other_bytes_is_rejected(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device = Device.new()
    start = _start(owner, ws, device).json()
    signature = crypto.b64u(crypto.sign(device.private_key, crypto.TAG_ENROLL, b"something else"))
    response = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/devices/enrollments/{start['enrollment_id']}/complete",
        {"signature": signature},
    )
    assert response.status_code == 401


def test_expired_enrollment_challenge(app_factory: Any, clock: FakeClock) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device = Device.new()
    start = _start(owner, ws, device).json()
    clock.advance(seconds=301)
    response = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/devices/enrollments/{start['enrollment_id']}/complete",
        {"signature": device.sign_enrollment(start["message"])},
    )
    assert response.status_code == 410


def test_duplicate_and_malformed_public_keys(app_factory: Any) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device = enroll(owner, ws)
    assert _start(owner, ws, device).status_code == 409
    bad = owner.call(
        "POST",
        f"/v1/workspaces/{ws}/devices/enrollments",
        {
            "public_key": crypto.b64u(b"\x01" * 31) + "AAAAAAAAAAAA",
            "name": "x",
            "platform": "p",
            "key_storage": "software",
        },
    )
    assert bad.status_code == 422


def test_member_device_needs_approval_and_cannot_self_approve(
    app_factory: Any, clock: FakeClock
) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    worker = invite_and_join(owner, ws, app_factory, role="field")
    device = enroll(worker, ws)
    statuses = {
        d["id"]: d["status"] for d in worker.client.get(f"/v1/workspaces/{ws}/devices").json()
    }
    assert statuses[device.device_id] == "pending"
    ts = int(clock.now.timestamp())
    pending = worker.client.get(
        "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=ts)
    )
    assert pending.status_code == 401
    self_approve = worker.call(
        "POST", f"/v1/workspaces/{ws}/devices/{device.device_id}/actions", {"action": "approve"}
    )
    assert self_approve.status_code == 403
    approved = owner.call(
        "POST", f"/v1/workspaces/{ws}/devices/{device.device_id}/actions", {"action": "approve"}
    )
    assert approved.json() == {"status": "trusted"}
    ok = worker.client.get(
        "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=ts)
    )
    assert ok.status_code == 200
    assert ok.json()["device_id"] == device.device_id


def test_revoked_is_terminal_and_owner_can_revoke_own_device(
    app_factory: Any, clock: FakeClock
) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device = enroll(owner, ws)
    base = f"/v1/workspaces/{ws}/devices/{device.device_id}/actions"
    assert owner.call("POST", base, {"action": "revoke", "reason": "lost"}).json() == {
        "status": "revoked"
    }
    assert owner.call("POST", base, {"action": "reactivate"}).status_code == 403
    ts = int(clock.now.timestamp())
    response = owner.client.get(
        "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=ts)
    )
    assert response.status_code == 401


# ------------------------------------------------------------------ signed requests: replay and tampering


def _trusted(app_factory: Any) -> tuple[Any, str, Device]:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    return owner, ws, enroll(owner, ws)


def test_valid_signed_request(app_factory: Any, clock: FakeClock) -> None:
    _owner, ws, device = _trusted(app_factory)
    headers = device.headers("GET", "/v1/device/whoami", b"", ts=int(clock.now.timestamp()))
    response = app_factory().get("/v1/device/whoami", headers=headers)  # no cookie needed
    assert response.status_code == 200
    assert response.json()["workspace_id"] == ws


def test_replayed_request_is_rejected(app_factory: Any, clock: FakeClock) -> None:
    _owner, _ws, device = _trusted(app_factory)
    client = app_factory()
    headers = device.headers("GET", "/v1/device/whoami", b"", ts=int(clock.now.timestamp()))
    assert client.get("/v1/device/whoami", headers=headers).status_code == 200
    replay = client.get("/v1/device/whoami", headers=headers)
    assert replay.status_code == 401
    assert "replay" in replay.json()["detail"]


def test_stale_and_future_timestamps_are_rejected(app_factory: Any, clock: FakeClock) -> None:
    _owner, _ws, device = _trusted(app_factory)
    client = app_factory()
    now = int(clock.now.timestamp())
    for ts in (now - 301, now + 301):
        response = client.get(
            "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=ts)
        )
        assert response.status_code == 401
    edge = client.get(
        "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=now - 299)
    )
    assert edge.status_code == 200


def test_tampered_body_path_and_wrong_key_are_rejected(app_factory: Any, clock: FakeClock) -> None:
    _owner, _ws, device = _trusted(app_factory)
    client = app_factory()
    ts = int(clock.now.timestamp())
    signed_body = json.dumps({"ttl_seconds": 600}).encode()
    headers = device.headers("POST", "/v1/device/grants", signed_body, ts=ts)
    tampered = client.post(
        "/v1/device/grants", content=json.dumps({"ttl_seconds": 86400}).encode(), headers=headers
    )
    assert tampered.status_code == 401
    other_path = device.headers("GET", "/v1/device/revocations", b"", ts=ts)
    assert client.get("/v1/device/whoami", headers=other_path).status_code == 401
    attacker = Device.new()
    forged = device.headers("GET", "/v1/device/whoami", b"", ts=ts, key=attacker.private_key)
    assert client.get("/v1/device/whoami", headers=forged).status_code == 401


def test_unknown_device_and_malformed_headers(app_factory: Any, clock: FakeClock) -> None:
    client = app_factory()
    ghost = Device.new()
    ghost.device_id = "00000000-0000-4000-8000-000000000000"
    response = client.get(
        "/v1/device/whoami",
        headers=ghost.headers("GET", "/v1/device/whoami", b"", ts=int(clock.now.timestamp())),
    )
    assert response.status_code == 401
    assert client.get("/v1/device/whoami", headers={"x-gr-device": "nope"}).status_code == 401
    assert client.get("/v1/device/whoami").status_code == 401


def test_suspended_device_is_rejected_until_reactivated(app_factory: Any, clock: FakeClock) -> None:
    owner, ws, device = _trusted(app_factory)
    base = f"/v1/workspaces/{ws}/devices/{device.device_id}/actions"
    owner.call("POST", base, {"action": "suspend"})
    ts = int(clock.now.timestamp())
    client = app_factory()
    assert (
        client.get(
            "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=ts)
        ).status_code
        == 401
    )
    owner.call("POST", base, {"action": "reactivate"})
    assert (
        client.get(
            "/v1/device/whoami", headers=device.headers("GET", "/v1/device/whoami", b"", ts=ts)
        ).status_code
        == 200
    )
