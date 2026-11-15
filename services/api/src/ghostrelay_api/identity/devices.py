"""Device enrollment (proof of possession), trust lifecycle and device-signed request authentication."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy.exc import IntegrityError

from ghostrelay_api.identity import audit, crypto
from ghostrelay_api.identity.errors import (
    ApiError,
    conflict,
    gone,
    invalid,
    not_found,
    policy,
    unauthenticated,
)
from ghostrelay_api.identity.workspaces import signer

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx
    from ghostrelay_api.identity.rbac import WorkspaceContext

KEY_STORAGE = {"webcrypto-nonextractable", "os-keystore", "hardware", "software"}
_NONCE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")

# Allowed transitions. `revoked` is terminal.
TRANSITIONS: dict[str, set[str]] = {
    "approve": {"pending"},
    "suspend": {"pending", "trusted"},
    "reactivate": {"suspended"},
    "revoke": {"pending", "trusted", "suspended"},
}


def enrollment_message(
    workspace_id: uuid.UUID, enrollment_id: uuid.UUID, challenge: bytes, public_key: bytes
) -> bytes:
    """Bytes the device signs to prove possession of its private key (tag TAG_ENROLL)."""
    return b"|".join(
        [
            str(workspace_id).encode(),
            str(enrollment_id).encode(),
            crypto.b64u(challenge).encode(),
            crypto.b64u(public_key).encode(),
        ]
    )


def start_enrollment(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    *,
    public_key_b64: str,
    name: str,
    platform: str,
    key_storage: str,
    now: datetime,
) -> dict[str, Any]:
    ctx.require("devices:enroll")
    try:
        public_key = crypto.b64u_decode(public_key_b64)
        crypto.validate_public_key(public_key)
    except crypto.CryptoError as exc:
        raise invalid(f"public_key: {exc}") from None
    if key_storage not in KEY_STORAGE:
        raise invalid("key_storage: unsupported value")
    if not 1 <= len(name.strip()) <= 80 or not 1 <= len(platform.strip()) <= 80:
        raise invalid("name and platform must be 1-80 characters")
    if tx.one("SELECT 1 FROM device_keys WHERE public_key = :k", {"k": public_key}):
        raise conflict("this public key is already enrolled")
    enrollment_id = uuid.uuid4()
    challenge = crypto.sha256(crypto.random_token(32).encode())
    sas = crypto.short_authentication_string(public_key, challenge)
    expires = now + timedelta(seconds=settings.enrollment_ttl_seconds)
    tx.run(
        "INSERT INTO device_enrollments (id, workspace_id, membership_id, user_id, public_key, name, platform, "
        "key_storage, challenge, sas, created_at, expires_at) VALUES (:id, app_workspace_id(), :m, :u, :k, :n, :p, "
        ":ks, :c, :sas, :now, :exp)",
        {
            "id": enrollment_id,
            "m": ctx.membership_id,
            "u": ctx.user_id,
            "k": public_key,
            "n": name.strip(),
            "p": platform.strip(),
            "ks": key_storage,
            "c": challenge,
            "sas": sas,
            "now": now,
            "exp": expires,
        },
    )
    return {
        "enrollment_id": enrollment_id,
        "challenge": crypto.b64u(challenge),
        "message": crypto.b64u(
            crypto.TAG_ENROLL
            + enrollment_message(ctx.workspace_id, enrollment_id, challenge, public_key)
        ),
        "sas": sas,
        "expires_at": expires,
    }


def complete_enrollment(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    *,
    enrollment_id: uuid.UUID,
    signature_b64: str,
    meta: RequestMeta,
    now: datetime,
) -> dict[str, Any]:
    ctx.require("devices:enroll")
    row = tx.one(
        "SELECT * FROM device_enrollments WHERE id = :id AND user_id = :u FOR UPDATE",
        {"id": enrollment_id, "u": ctx.user_id},
    )
    if row is None:
        raise not_found("enrollment")
    if row.completed_at is not None:
        raise gone("enrollment challenge was already used")
    if row.expires_at <= now:
        raise gone("enrollment challenge expired")
    try:
        signature = crypto.b64u_decode(signature_b64)
    except crypto.CryptoError:
        signature = b""
    message = enrollment_message(
        ctx.workspace_id, enrollment_id, bytes(row.challenge), bytes(row.public_key)
    )
    if not crypto.verify(bytes(row.public_key), crypto.TAG_ENROLL, message, signature):
        audit.record(
            tx,
            action="device.enrollment_rejected",
            meta=meta,
            now=now,
            workspace_id=ctx.workspace_id,
            actor_user_id=ctx.user_id,
            outcome="denied",
            target_type="enrollment",
            target_id=enrollment_id,
            details={"reason": "invalid_proof_of_possession"},
            signer=signer(tx, settings, ctx.workspace_id),
        )
        tx.run(
            "UPDATE device_enrollments SET completed_at = :now WHERE id = :id",
            {"now": now, "id": enrollment_id},
        )
        # Commit the burn of the challenge and the audit record, then report failure.
        raise _DeferredError(
            ApiError(401, "AuthzError", "Unauthorized", "proof of possession failed")
        )
    auto_trust = ctx.has("devices:approve")
    device_id = uuid.uuid4()
    status = "trusted" if auto_trust else "pending"
    tx.run(
        "INSERT INTO devices (id, workspace_id, membership_id, user_id, name, platform, key_storage, status, sas, "
        "enrolled_at, approved_at, approved_by) VALUES (:id, app_workspace_id(), :m, :u, :n, :p, :ks, :s, :sas, :now, "
        ":appr_at, :appr_by)",
        {
            "id": device_id,
            "m": row.membership_id,
            "u": ctx.user_id,
            "n": row.name,
            "p": row.platform,
            "ks": row.key_storage,
            "s": status,
            "sas": row.sas,
            "now": now,
            "appr_at": now if auto_trust else None,
            "appr_by": ctx.user_id if auto_trust else None,
        },
    )
    try:
        with tx.conn.begin_nested():
            tx.run(
                "INSERT INTO device_keys (id, workspace_id, device_id, public_key, status, created_at) "
                "VALUES (:id, app_workspace_id(), :d, :k, 'active', :now)",
                {"id": uuid.uuid4(), "d": device_id, "k": row.public_key, "now": now},
            )
    except IntegrityError as exc:
        raise conflict("this public key is already enrolled") from exc
    tx.run(
        "UPDATE device_enrollments SET completed_at = :now, device_id = :d WHERE id = :id",
        {"now": now, "d": device_id, "id": enrollment_id},
    )
    audit.record(
        tx,
        action="device.enrolled",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        actor_device_id=device_id,
        target_type="device",
        target_id=device_id,
        details={"status": status, "key_storage": row.key_storage, "sas": row.sas},
        signer=signer(tx, settings, ctx.workspace_id),
    )
    return {"device_id": device_id, "status": status}


class _DeferredError(Exception):
    """Raised inside a transaction that must still commit; routes re-raise `error` after commit."""

    def __init__(self, error: ApiError) -> None:
        super().__init__(error.title)
        self.error = error


DeferredError = _DeferredError


def list_devices(tx: Tx, ctx: WorkspaceContext) -> list[dict[str, Any]]:
    everyone = ctx.has("devices:read")
    rows = tx.all(
        "SELECT d.id, d.user_id, u.display_name AS owner_name, d.name, d.platform, d.key_storage, d.status, d.sas, "
        "d.enrolled_at, d.approved_at, d.suspended_at, d.revoked_at, d.revoked_reason, d.last_seen_at, "
        "(SELECT k.public_key FROM device_keys k WHERE k.device_id = d.id ORDER BY k.created_at DESC LIMIT 1) AS public_key "
        "FROM devices d JOIN users u ON u.id = d.user_id WHERE (:all OR d.user_id = :u) ORDER BY d.enrolled_at DESC",
        {"all": everyone, "u": ctx.user_id},
    )
    return [
        {
            **dict(r._mapping),
            "public_key": crypto.b64u(bytes(r.public_key)) if r.public_key else None,
        }
        for r in rows
    ]


def change_device_state(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    *,
    device_id: uuid.UUID,
    action: str,
    reason: str | None,
    meta: RequestMeta,
    now: datetime,
) -> str:
    row = tx.one(
        "SELECT id, user_id, status FROM devices WHERE id = :d FOR UPDATE", {"d": device_id}
    )
    if row is None or (row.user_id != ctx.user_id and not ctx.has("devices:read")):
        raise not_found("device")
    own = row.user_id == ctx.user_id
    if action == "approve":
        ctx.require("devices:approve")
    elif action == "revoke" and own:
        pass  # anyone may revoke their own device (lost or stolen)
    else:
        ctx.require("devices:manage")
    if row.status not in TRANSITIONS[action]:
        raise policy(f"cannot {action} a device in state '{row.status}'")
    new_status = {
        "approve": "trusted",
        "suspend": "suspended",
        "reactivate": "trusted",
        "revoke": "revoked",
    }[action]
    tx.run(
        "UPDATE devices SET status = :s, approved_at = CASE WHEN :s = 'trusted' THEN :now ELSE approved_at END, "
        "approved_by = CASE WHEN :s = 'trusted' THEN :u ELSE approved_by END, "
        "suspended_at = CASE WHEN :s = 'suspended' THEN :now ELSE suspended_at END, "
        "revoked_at = CASE WHEN :s = 'revoked' THEN :now ELSE revoked_at END, "
        "revoked_by = CASE WHEN :s = 'revoked' THEN :u ELSE revoked_by END, "
        "revoked_reason = CASE WHEN :s = 'revoked' THEN :r ELSE revoked_reason END WHERE id = :d",
        {"s": new_status, "now": now, "u": ctx.user_id, "r": reason, "d": device_id},
    )
    if new_status in {"suspended", "revoked"}:
        tx.run(
            "UPDATE authorization_grants SET revoked_at = :now, revoked_by = :u, revoked_reason = :r "
            "WHERE device_id = :d AND revoked_at IS NULL",
            {"now": now, "u": ctx.user_id, "r": f"device_{new_status}", "d": device_id},
        )
        tx.run(
            "UPDATE workspaces SET revocation_epoch = revocation_epoch + 1 WHERE id = app_workspace_id()"
        )
    if new_status == "revoked":
        tx.run(
            "UPDATE device_keys SET status = 'revoked', revoked_at = :now WHERE device_id = :d AND status = 'active'",
            {"now": now, "d": device_id},
        )
    audit.record(
        tx,
        action=f"device.{action}",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="device",
        target_id=device_id,
        details={"from": row.status, "to": new_status, "reason": reason},
        signer=signer(tx, settings, ctx.workspace_id),
    )
    return new_status


# ------------------------------------------------------------------ device-signed requests


@dataclass(frozen=True)
class DeviceIdentity:
    workspace_id: uuid.UUID
    device_id: uuid.UUID
    user_id: uuid.UUID
    membership_id: uuid.UUID
    public_key: bytes


def request_signing_string(
    method: str, path_with_query: str, body: bytes, timestamp: str, nonce: str, device_id: str
) -> bytes:
    return "\n".join(
        [
            crypto.TAG_REQUEST,
            method.upper(),
            path_with_query,
            crypto.sha256(body).hex(),
            timestamp,
            nonce,
            device_id,
        ]
    ).encode("utf-8")


def authenticate_device_request(
    tx: Tx,
    settings: Settings,
    *,
    headers: dict[str, str],
    method: str,
    path_with_query: str,
    body: bytes,
    now: datetime,
) -> DeviceIdentity:
    device_header = headers.get("x-gr-device", "")
    timestamp = headers.get("x-gr-timestamp", "")
    nonce = headers.get("x-gr-nonce", "")
    signature_b64 = headers.get("x-gr-signature", "")
    try:
        device_id = uuid.UUID(device_header)
        ts = int(timestamp)
        signature = crypto.b64u_decode(signature_b64)
    except ValueError, crypto.CryptoError:
        raise unauthenticated("missing or malformed device signature headers") from None
    if not _NONCE.fullmatch(nonce):
        raise unauthenticated("malformed nonce")
    if abs(int(now.timestamp()) - ts) > settings.request_skew_seconds:
        raise unauthenticated("request timestamp outside the allowed window")
    rows = tx.all("SELECT * FROM auth_resolve_device(:d)", {"d": device_id})
    if not rows:
        raise unauthenticated("unknown device")
    first = rows[0]
    if first.device_status != "trusted" or first.membership_status != "active":
        raise unauthenticated(f"device is {first.device_status}")
    message = request_signing_string(
        method, path_with_query, body, timestamp, nonce, str(device_id)
    )
    key = next(
        (
            bytes(r.public_key)
            for r in rows
            if crypto.verify(bytes(r.public_key), b"", message, signature)
        ),
        None,
    )
    if key is None:
        raise unauthenticated("invalid device signature")
    tx.set_user(first.user_id)
    tx.enter_workspace(first.workspace_id)
    tx.run(
        "DELETE FROM request_nonces WHERE device_id = :d AND expires_at < :now",
        {"d": device_id, "now": now},
    )
    try:
        with tx.conn.begin_nested():
            tx.run(
                "INSERT INTO request_nonces (workspace_id, device_id, nonce, expires_at) "
                "VALUES (:w, :d, :n, :exp)",
                {
                    "w": first.workspace_id,
                    "d": device_id,
                    "n": nonce,
                    "exp": datetime.fromtimestamp(ts, now.tzinfo)
                    + timedelta(seconds=settings.request_skew_seconds),
                },
            )
    except IntegrityError:
        raise unauthenticated("replayed request (nonce already used)") from None
    tx.run("UPDATE devices SET last_seen_at = :now WHERE id = :d", {"now": now, "d": device_id})
    return DeviceIdentity(first.workspace_id, device_id, first.user_id, first.membership_id, key)
