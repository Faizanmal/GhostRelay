"""Offline grants: issuance limits, offline verification, expiry, revocation during partitions."""

from __future__ import annotations

import json
from typing import Any

import pytest

from ghostrelay_api.identity import crypto
from ghostrelay_api.identity.grants import (
    GrantRejected,
    capability_allows,
    verify_grant,
    verify_revocation_list,
)
from tests.identity.conftest import (
    Device,
    FakeClock,
    create_workspace,
    enroll,
    invite_and_join,
    signup,
)


def _request_grant(
    app_factory: Any, device: Device, clock: FakeClock, body: dict[str, Any] | None = None
) -> Any:
    raw = json.dumps(body or {}).encode()
    headers = device.headers("POST", "/v1/device/grants", raw, ts=int(clock.now.timestamp()))
    return app_factory().post("/v1/device/grants", content=raw, headers=headers)


def _keys(owner: Any, ws: str) -> dict[str, bytes]:
    return {
        k["kid"]: crypto.b64u_decode(k["public_key"])
        for k in owner.client.get(f"/v1/workspaces/{ws}/keys").json()
    }


@pytest.fixture
def setup(app_factory: Any, clock: FakeClock) -> dict[str, Any]:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    device = enroll(owner, ws)
    response = _request_grant(app_factory, device, clock)
    assert response.status_code == 201, response.text
    return {
        "owner": owner,
        "ws": ws,
        "device": device,
        "grant": response.json(),
        "keys": _keys(owner, ws),
    }


def test_grant_verifies_offline_and_excludes_consequential_permissions(
    setup: dict[str, Any], clock: FakeClock
) -> None:
    grant = verify_grant(
        setup["grant"]["token"],
        workspace_id=setup["ws"],
        keys=setup["keys"],
        now=int(clock.now.timestamp()),
        device_public_key=setup["device"].public_key,
    )
    caps = set(grant.capabilities)
    assert {"tasks:write", "sync:replicate", "workspace:read"} <= caps
    assert caps.isdisjoint(
        {
            "members:invite",
            "members:manage",
            "devices:approve",
            "devices:manage",
            "workspace:manage",
            "approvals:grant",
            "devices:enroll",
        }
    )
    assert grant.payload["exp"] - grant.payload["iat"] == 86_400


def test_grant_expiry_with_clock_skew(setup: dict[str, Any]) -> None:
    payload = setup["grant"]["payload"]
    kwargs = {"workspace_id": setup["ws"], "keys": setup["keys"], "skew": 300}
    verify_grant(
        setup["grant"]["token"], now=payload["exp"] + 299, **kwargs
    )  # inside skew tolerance
    with pytest.raises(GrantRejected, match="expired"):
        verify_grant(setup["grant"]["token"], now=payload["exp"] + 300, **kwargs)
    with pytest.raises(GrantRejected, match="not yet valid"):
        verify_grant(setup["grant"]["token"], now=payload["nbf"] - 301, **kwargs)


def test_tampered_or_foreign_grants_are_rejected(setup: dict[str, Any], clock: FakeClock) -> None:
    token: str = setup["grant"]["token"]
    now = int(clock.now.timestamp())
    prefix, body, sig = token.split(".")
    payload = json.loads(crypto.b64u_decode(body))
    payload["caps"] = [*payload["caps"], "members:manage"]
    forged = f"{prefix}.{crypto.b64u(crypto.canonical_json(payload))}.{sig}"
    with pytest.raises(GrantRejected, match="signature"):
        verify_grant(forged, workspace_id=setup["ws"], keys=setup["keys"], now=now)
    with pytest.raises(GrantRejected, match="another workspace"):
        verify_grant(
            token, workspace_id="00000000-0000-4000-8000-000000000000", keys=setup["keys"], now=now
        )
    with pytest.raises(GrantRejected, match="unknown signing key"):
        verify_grant(token, workspace_id=setup["ws"], keys={}, now=now)
    with pytest.raises(GrantRejected, match="different device key"):
        verify_grant(
            token,
            workspace_id=setup["ws"],
            keys=setup["keys"],
            now=now,
            device_public_key=Device.new().public_key,
        )
    with pytest.raises(GrantRejected, match="malformed"):
        verify_grant("grv1.not-a-token", workspace_id=setup["ws"], keys=setup["keys"], now=now)


def test_revocation_during_partition(
    setup: dict[str, Any], clock: FakeClock, app_factory: Any
) -> None:
    owner, ws = setup["owner"], setup["ws"]
    token, now = setup["grant"]["token"], int(clock.now.timestamp())
    stale_list = owner.client.get(f"/v1/workspaces/{ws}/revocations").json()
    stale = verify_revocation_list(stale_list["token"], workspace_id=ws, keys=setup["keys"])
    assert (
        owner.call(
            "POST",
            f"/v1/workspaces/{ws}/grants/{setup['grant']['grant_id']}/revoke",
            {"reason": "test"},
        ).status_code
        == 204
    )
    # A partitioned peer that only has the stale list still accepts the grant (documented, bounded by exp).
    verify_grant(token, workspace_id=ws, keys=setup["keys"], now=now, revocations=stale)
    fresh_doc = owner.client.get(f"/v1/workspaces/{ws}/revocations").json()
    fresh = verify_revocation_list(fresh_doc["token"], workspace_id=ws, keys=setup["keys"])
    assert fresh["epoch"] > stale["epoch"]
    with pytest.raises(GrantRejected, match="grant revoked"):
        verify_grant(token, workspace_id=ws, keys=setup["keys"], now=now, revocations=fresh)


def test_device_revocation_reaches_offline_verifiers_via_list(
    setup: dict[str, Any], clock: FakeClock, app_factory: Any
) -> None:
    owner, ws, device = setup["owner"], setup["ws"], setup["device"]
    second = _request_grant(app_factory, device, clock).json()
    owner.call(
        "POST", f"/v1/workspaces/{ws}/devices/{device.device_id}/actions", {"action": "revoke"}
    )
    revocations = verify_revocation_list(
        owner.client.get(f"/v1/workspaces/{ws}/revocations").json()["token"],
        workspace_id=ws,
        keys=setup["keys"],
    )
    assert device.device_id in revocations["devices"]
    with pytest.raises(GrantRejected):
        verify_grant(
            second["token"],
            workspace_id=ws,
            keys=setup["keys"],
            now=int(clock.now.timestamp()),
            revocations=revocations,
        )
    assert _request_grant(app_factory, device, clock).status_code == 401  # online refusal


def test_revocation_list_signature_and_tenant_are_checked(
    setup: dict[str, Any], app_factory: Any
) -> None:
    owner, ws = setup["owner"], setup["ws"]
    other_owner = signup(app_factory)
    other_ws = create_workspace(other_owner)
    other_list = other_owner.client.get(f"/v1/workspaces/{other_ws}/revocations").json()["token"]
    with pytest.raises(GrantRejected):
        verify_revocation_list(
            other_list, workspace_id=ws, keys=setup["keys"] | _keys(other_owner, other_ws)
        )
    own = owner.client.get(f"/v1/workspaces/{ws}/revocations").json()["token"]
    prefix, body, sig = own.split(".")
    payload = json.loads(crypto.b64u_decode(body))
    payload["epoch"] += 1000  # rollback/forgery attempt: claim a newer list without the key
    with pytest.raises(GrantRejected, match="signature"):
        verify_revocation_list(
            f"{prefix}.{crypto.b64u(crypto.canonical_json(payload))}.{sig}",
            workspace_id=ws,
            keys=setup["keys"],
        )


def test_ttl_is_capped_by_workspace_policy(
    setup: dict[str, Any], app_factory: Any, clock: FakeClock
) -> None:
    owner, ws, device = setup["owner"], setup["ws"], setup["device"]
    assert (
        owner.call("PATCH", f"/v1/workspaces/{ws}", {"offline_grant_ttl_seconds": 600}).status_code
        == 200
    )
    assert _request_grant(app_factory, device, clock, {"ttl_seconds": 3600}).status_code == 422
    short = _request_grant(app_factory, device, clock, {"ttl_seconds": 600}).json()
    assert short["payload"]["exp"] - short["payload"]["iat"] == 600
    assert (
        owner.call(
            "PATCH", f"/v1/workspaces/{ws}", {"offline_grant_ttl_seconds": 999_999}
        ).status_code
        == 422
    )


def test_cannot_request_capabilities_not_held(
    setup: dict[str, Any], app_factory: Any, clock: FakeClock
) -> None:
    response = _request_grant(
        app_factory, setup["device"], clock, {"capabilities": ["members:manage"]}
    )
    assert response.status_code == 403
    narrow = _request_grant(
        app_factory, setup["device"], clock, {"capabilities": ["tasks:read"]}
    ).json()
    assert narrow["payload"]["caps"] == ["tasks:read"]


def test_scoped_member_gets_scoped_capabilities(app_factory: Any, clock: FakeClock) -> None:
    owner = signup(app_factory)
    ws = create_workspace(owner)
    site = owner.call(
        "POST", f"/v1/workspaces/{ws}/resources", {"type": "site", "name": "S"}
    ).json()["id"]
    zone = owner.call(
        "POST", f"/v1/workspaces/{ws}/resources", {"type": "zone", "name": "Z", "parent_id": site}
    ).json()["id"]
    worker = invite_and_join(owner, ws, app_factory, role="field", resource_id=zone)
    device = enroll(worker, ws)
    owner.call(
        "POST", f"/v1/workspaces/{ws}/devices/{device.device_id}/actions", {"action": "approve"}
    )
    caps = _request_grant(app_factory, device, clock).json()["payload"]["caps"]
    assert f"tasks:write@{zone}" in caps
    assert "tasks:write" not in caps
    assert capability_allows(caps, "tasks:write", [zone, site])
    assert not capability_allows(caps, "tasks:write", [site])


def test_key_rotation_keeps_old_grants_verifiable(
    setup: dict[str, Any], clock: FakeClock, app_factory: Any
) -> None:
    owner, ws = setup["owner"], setup["ws"]
    rotated = owner.call("POST", f"/v1/workspaces/{ws}/keys/rotate")
    assert rotated.status_code == 200
    keys = {k["kid"]: crypto.b64u_decode(k["public_key"]) for k in rotated.json()}
    assert len(keys) == 2
    verify_grant(
        setup["grant"]["token"], workspace_id=ws, keys=keys, now=int(clock.now.timestamp())
    )
    new = _request_grant(app_factory, setup["device"], clock).json()
    assert new["payload"]["kid"] != setup["grant"]["payload"]["kid"]
    assert owner.client.get(f"/v1/workspaces/{ws}/audit/verify").json()["ok"] is True


@pytest.mark.parametrize("text", ["AB", "AAB", "A+B", "A/B", "AA==", "A A", "QQ=="])
def test_base64url_decoding_is_strict(text: str) -> None:
    """Non-canonical trailing bits, padding, standard-alphabet or stray characters are rejected,
    so a signature or key has exactly one accepted token encoding (found by the TS property test)."""
    with pytest.raises(crypto.CryptoError):
        crypto.b64u_decode(text)
    assert crypto.b64u_decode("QQ") == b"A"
