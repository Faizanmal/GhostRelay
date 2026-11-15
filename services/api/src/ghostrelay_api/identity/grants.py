"""Offline authorization grants and signed revocation lists (docs/security/offline-authorization.md)."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from ghostrelay_api.identity import audit, crypto
from ghostrelay_api.identity.errors import invalid, not_found, policy
from ghostrelay_api.identity.workspaces import signer

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx
    from ghostrelay_api.identity.devices import DeviceIdentity
    from ghostrelay_api.identity.rbac import WorkspaceContext

GRANT_PREFIX = "grv1"
REVOCATION_PREFIX = "rlv1"


def _encode(prefix: str, tag: bytes, payload: dict[str, Any], private_key: bytes) -> str:
    body = crypto.canonical_json(payload)
    return f"{prefix}.{crypto.b64u(body)}.{crypto.b64u(crypto.sign(private_key, tag, body))}"


def offline_capabilities(tx: Tx, ctx: WorkspaceContext, requested: list[str] | None) -> list[str]:
    eligible = {r[0] for r in tx.all("SELECT key FROM permissions WHERE offline_eligible")}
    caps = {
        g.permission if g.resource_id is None else f"{g.permission}@{g.resource_id}"
        for g in ctx.grants
        if g.permission in eligible
    }
    if requested is not None:
        unknown = set(requested) - caps
        if unknown:
            raise policy(
                "cannot request capabilities you do not hold or that are not offline-eligible: "
                + ", ".join(sorted(unknown))
            )
        caps = set(requested)
    return sorted(caps)


def issue_grant(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    device: DeviceIdentity,
    *,
    requested: list[str] | None,
    ttl_seconds: int | None,
    meta: RequestMeta,
    now: datetime,
) -> dict[str, Any]:
    ctx.require("grants:issue_offline")
    workspace = tx.one(
        "SELECT offline_grant_ttl_seconds, revocation_epoch FROM workspaces WHERE id = :w",
        {"w": ctx.workspace_id},
    )
    assert workspace is not None  # noqa: S101 - context already proved the workspace exists
    max_ttl = int(workspace.offline_grant_ttl_seconds)
    ttl = max_ttl if ttl_seconds is None else ttl_seconds
    if not 60 <= ttl <= max_ttl:
        raise invalid(f"ttl_seconds: must be between 60 and the workspace limit {max_ttl}")
    caps = offline_capabilities(tx, ctx, requested)
    if not caps:
        raise policy("no offline-eligible capabilities")
    key = signer(tx, settings, ctx.workspace_id)
    grant_id = uuid.uuid4()
    iat = int(now.timestamp())
    payload = {
        "v": 1,
        "typ": "offline-grant",
        "jti": str(grant_id),
        "iss": str(ctx.workspace_id),
        "kid": str(key.key_id),
        "sub": str(ctx.user_id),
        "dev": str(device.device_id),
        "dpk": crypto.b64u(device.public_key),
        "caps": caps,
        "iat": iat,
        "nbf": iat,
        "exp": iat + ttl,
        "rev": int(workspace.revocation_epoch),
    }
    token = _encode(GRANT_PREFIX, crypto.TAG_GRANT, payload, key.private_key)
    tx.run(
        "INSERT INTO authorization_grants (id, workspace_id, device_id, user_id, key_id, capabilities, issued_at, "
        "not_before, expires_at) VALUES (:id, app_workspace_id(), :d, :u, :k, :c, :iat, :nbf, :exp)",
        {
            "id": grant_id,
            "d": device.device_id,
            "u": ctx.user_id,
            "k": key.key_id,
            "c": caps,
            "iat": now,
            "nbf": now,
            "exp": now + timedelta(seconds=ttl),
        },
    )
    audit.record(
        tx,
        action="grant.issued",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        actor_device_id=device.device_id,
        target_type="grant",
        target_id=grant_id,
        details={"caps": caps, "ttl": ttl},
        signer=key,
    )
    return {"grant_id": grant_id, "token": token, "payload": payload}


def list_grants(tx: Tx, ctx: WorkspaceContext, now: datetime) -> list[dict[str, Any]]:
    everyone = ctx.has("devices:read")
    rows = tx.all(
        "SELECT g.id, g.device_id, d.name AS device_name, g.user_id, g.capabilities, g.issued_at, g.expires_at, "
        "g.revoked_at, g.revoked_reason FROM authorization_grants g JOIN devices d ON d.id = g.device_id "
        "WHERE (:all OR g.user_id = :u) ORDER BY g.issued_at DESC LIMIT 200",
        {"all": everyone, "u": ctx.user_id},
    )
    return [
        {
            **dict(r._mapping),
            "state": "revoked" if r.revoked_at else "expired" if r.expires_at <= now else "active",
        }
        for r in rows
    ]


def revoke_grant(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    grant_id: uuid.UUID,
    reason: str | None,
    meta: RequestMeta,
    now: datetime,
) -> None:
    row = tx.one("SELECT user_id FROM authorization_grants WHERE id = :g", {"g": grant_id})
    if row is None:
        raise not_found("grant")
    if row.user_id != ctx.user_id:
        ctx.require("devices:manage")
    if (
        tx.run(
            "UPDATE authorization_grants SET revoked_at = :now, revoked_by = :u, revoked_reason = :r "
            "WHERE id = :g AND revoked_at IS NULL",
            {"now": now, "u": ctx.user_id, "r": reason, "g": grant_id},
        )
        != 1
    ):
        raise policy("grant is already revoked")
    tx.run(
        "UPDATE workspaces SET revocation_epoch = revocation_epoch + 1 WHERE id = app_workspace_id()"
    )
    audit.record(
        tx,
        action="grant.revoked",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="grant",
        target_id=grant_id,
        details={"reason": reason},
        signer=signer(tx, settings, ctx.workspace_id),
    )


def revocation_list(
    tx: Tx, settings: Settings, ctx: WorkspaceContext, now: datetime
) -> dict[str, Any]:
    epoch = int(
        tx.scalar("SELECT revocation_epoch FROM workspaces WHERE id = :w", {"w": ctx.workspace_id})
    )
    grants_revoked = sorted(
        str(r[0])
        for r in tx.all(
            "SELECT id FROM authorization_grants WHERE revoked_at IS NOT NULL AND expires_at > :now",
            {"now": now},
        )
    )
    devices = sorted(
        str(r[0]) for r in tx.all("SELECT id FROM devices WHERE status IN ('revoked', 'suspended')")
    )
    key = signer(tx, settings, ctx.workspace_id)
    payload = {
        "v": 1,
        "typ": "revocation-list",
        "iss": str(ctx.workspace_id),
        "kid": str(key.key_id),
        "epoch": epoch,
        "iat": int(now.timestamp()),
        "grants": grants_revoked,
        "devices": devices,
    }
    return {
        "token": _encode(REVOCATION_PREFIX, crypto.TAG_REVOCATIONS, payload, key.private_key),
        "payload": payload,
    }


# ------------------------------------------------------------------ reference offline verifier


class GrantRejected(ValueError):  # noqa: N818 - domain term used in docs and the TS verifier
    pass


@dataclass(frozen=True)
class VerifiedGrant:
    payload: dict[str, Any]

    @property
    def capabilities(self) -> list[str]:
        return list(self.payload["caps"])


def _decode(token: str, prefix: str, tag: bytes, keys: dict[str, bytes]) -> dict[str, Any]:
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != prefix:
        raise GrantRejected("malformed token")
    try:
        body = crypto.b64u_decode(parts[1])
        signature = crypto.b64u_decode(parts[2])
        payload = json.loads(body)
    except (crypto.CryptoError, ValueError) as exc:
        raise GrantRejected("malformed token") from exc
    if not isinstance(payload, dict) or crypto.canonical_json(payload) != body:
        raise GrantRejected("payload is not canonical")
    public = keys.get(str(payload.get("kid")))
    if public is None:
        raise GrantRejected("unknown signing key")
    if not crypto.verify(public, tag, body, signature):
        raise GrantRejected("invalid signature")
    return payload


def verify_revocation_list(
    token: str, *, workspace_id: str, keys: dict[str, bytes]
) -> dict[str, Any]:
    payload = _decode(token, REVOCATION_PREFIX, crypto.TAG_REVOCATIONS, keys)
    if payload.get("typ") != "revocation-list" or payload.get("iss") != workspace_id:
        raise GrantRejected("revocation list is for another workspace")
    return payload


def verify_grant(
    token: str,
    *,
    workspace_id: str,
    keys: dict[str, bytes],
    now: int,
    skew: int = 300,
    revocations: dict[str, Any] | None = None,
    device_public_key: bytes | None = None,
) -> VerifiedGrant:
    """Offline verification. `revocations` is the newest verified revocation list payload, if any."""
    payload = _decode(token, GRANT_PREFIX, crypto.TAG_GRANT, keys)
    if payload.get("v") != 1 or payload.get("typ") != "offline-grant":
        raise GrantRejected("unsupported grant type")
    if payload.get("iss") != workspace_id:
        raise GrantRejected("grant was issued by another workspace")
    if now + skew < int(payload["nbf"]):
        raise GrantRejected("grant not yet valid")
    if now - skew >= int(payload["exp"]):
        raise GrantRejected("grant expired")
    if device_public_key is not None and crypto.b64u(device_public_key) != payload.get("dpk"):
        raise GrantRejected("grant is bound to a different device key")
    if revocations is not None:
        if payload["jti"] in revocations.get("grants", []):
            raise GrantRejected("grant revoked")
        if payload["dev"] in revocations.get("devices", []):
            raise GrantRejected("device revoked")
    return VerifiedGrant(payload)


def capability_allows(
    caps: list[str], permission: str, resource_path: list[str] | None = None
) -> bool:
    """`resource_path` lists the target resource id and its ancestors (nearest first)."""
    if permission in caps:
        return True
    return any(f"{permission}@{rid}" in caps for rid in (resource_path or []))
