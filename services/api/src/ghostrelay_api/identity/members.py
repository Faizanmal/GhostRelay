"""Membership, invitations, role bindings and scoped resources."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from sqlalchemy.exc import IntegrityError

from ghostrelay_api.identity import audit, crypto, rbac
from ghostrelay_api.identity.auth import normalize_email, token_hash
from ghostrelay_api.identity.errors import conflict, forbidden, gone, invalid, not_found, policy
from ghostrelay_api.identity.workspaces import signer

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx


def _role(tx: Tx, key: str) -> Any:
    row = tx.one("SELECT id, key, name FROM roles WHERE key = :k", {"k": key})
    if row is None:
        raise invalid(f"role: unknown role '{key}'")
    return row


def _resource(tx: Tx, resource_id: uuid.UUID | None) -> uuid.UUID | None:
    if resource_id is None:
        return None
    if tx.one("SELECT 1 FROM resources WHERE id = :r", {"r": resource_id}) is None:
        raise not_found("resource")
    return resource_id


def _revoke_member_devices(
    tx: Tx, membership_id: uuid.UUID, actor: uuid.UUID, reason: str, now: datetime
) -> int:
    devices = [
        r.id
        for r in tx.all(
            "UPDATE devices SET status = 'revoked', revoked_at = :now, revoked_by = :a, revoked_reason = :r "
            "WHERE membership_id = :m AND status <> 'revoked' RETURNING id",
            {"now": now, "a": actor, "r": reason, "m": membership_id},
        )
    ]
    if devices:
        tx.run(
            "UPDATE authorization_grants SET revoked_at = :now, revoked_by = :a, revoked_reason = :r "
            "WHERE device_id = ANY(:d) AND revoked_at IS NULL",
            {"now": now, "a": actor, "r": reason, "d": devices},
        )
        tx.run(
            "UPDATE device_keys SET status = 'revoked', revoked_at = :now WHERE device_id = ANY(:d) "
            "AND status = 'active'",
            {"now": now, "d": devices},
        )
        tx.run(
            "UPDATE workspaces SET revocation_epoch = revocation_epoch + 1 WHERE id = app_workspace_id()"
        )
    return len(devices)


# ------------------------------------------------------------------ members


def list_members(tx: Tx, ctx: rbac.WorkspaceContext) -> list[dict[str, Any]]:
    ctx.require("members:read")
    rows = tx.all(
        """
        SELECT m.id AS membership_id, m.user_id, m.status, m.created_at, u.email, u.display_name,
          COALESCE(json_agg(json_build_object('binding_id', b.id, 'role', r.key, 'role_name', r.name,
                   'resource_id', b.resource_id, 'resource_name', res.name))
                   FILTER (WHERE b.id IS NOT NULL), '[]') AS bindings
        FROM memberships m
        JOIN users u ON u.id = m.user_id
        LEFT JOIN role_bindings b ON b.membership_id = m.id
        LEFT JOIN roles r ON r.id = b.role_id
        LEFT JOIN resources res ON res.id = b.resource_id
        GROUP BY m.id, u.email, u.display_name ORDER BY u.display_name
        """
    )
    return [dict(r._mapping) for r in rows]


def _owner_count(tx: Tx) -> int:
    return int(
        tx.scalar(
            "SELECT count(DISTINCT m.id) FROM role_bindings b JOIN roles r ON r.id = b.role_id "
            "JOIN memberships m ON m.id = b.membership_id WHERE r.key = 'owner' AND b.resource_id IS NULL "
            "AND m.status = 'active'"
        )
    )


def _is_owner(tx: Tx, membership_id: uuid.UUID) -> bool:
    return (
        tx.one(
            "SELECT 1 FROM role_bindings b JOIN roles r ON r.id = b.role_id WHERE b.membership_id = :m "
            "AND r.key = 'owner' AND b.resource_id IS NULL",
            {"m": membership_id},
        )
        is not None
    )


def _membership(tx: Tx, membership_id: uuid.UUID) -> Any:
    row = tx.one("SELECT id, user_id, status FROM memberships WHERE id = :m", {"m": membership_id})
    if row is None:
        raise not_found("member")
    return row


def set_member_status(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    membership_id: uuid.UUID,
    status: str,
    meta: RequestMeta,
    now: datetime,
) -> None:
    ctx.require("members:manage")
    if status not in {"active", "suspended"}:
        raise invalid("status: must be active or suspended")
    member = _membership(tx, membership_id)
    if member.user_id == ctx.user_id:
        raise policy("you cannot change your own membership status")
    if _is_owner(tx, membership_id) and "owner" not in ctx.role_keys:
        raise forbidden("only owners can suspend owners")
    if status == "suspended" and _is_owner(tx, membership_id) and _owner_count(tx) <= 1:
        raise policy("cannot suspend the last owner")
    tx.run(
        "UPDATE memberships SET status = :s, updated_at = :now WHERE id = :m",
        {"s": status, "now": now, "m": membership_id},
    )
    revoked = 0
    if status == "suspended":
        revoked = _revoke_member_devices(
            tx, membership_id, ctx.user_id, "membership_suspended", now
        )
    audit.record(
        tx,
        action=f"member.{status}",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="membership",
        target_id=membership_id,
        details={"devices_revoked": revoked},
        signer=signer(tx, settings, ctx.workspace_id),
    )


def remove_member(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    membership_id: uuid.UUID,
    meta: RequestMeta,
    now: datetime,
) -> None:
    ctx.require("members:manage")
    member = _membership(tx, membership_id)
    if _is_owner(tx, membership_id) and ("owner" not in ctx.role_keys or _owner_count(tx) <= 1):
        raise policy("cannot remove this owner")
    # Devices and grants are revoked and kept for audit; then membership rows cascade-delete devices.
    revoked = _revoke_member_devices(tx, membership_id, ctx.user_id, "membership_removed", now)
    audit.record(
        tx,
        action="member.removed",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="membership",
        target_id=membership_id,
        details={"user_id": str(member.user_id), "devices_revoked": revoked},
        signer=signer(tx, settings, ctx.workspace_id),
    )
    tx.run(
        "UPDATE memberships SET status = 'suspended', updated_at = :now WHERE id = :m",
        {"now": now, "m": membership_id},
    )
    tx.run("DELETE FROM role_bindings WHERE membership_id = :m", {"m": membership_id})


def add_binding(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    membership_id: uuid.UUID,
    role_key: str,
    resource_id: uuid.UUID | None,
    meta: RequestMeta,
    now: datetime,
) -> uuid.UUID:
    ctx.require("members:manage")
    _membership(tx, membership_id)
    role = _role(tx, role_key)
    rbac.assert_can_grant_role(ctx, role.key, rbac.role_permissions(tx, role.id))
    if role.key == "owner" and resource_id is not None:
        raise invalid("owner role cannot be resource-scoped")
    binding_id = uuid.uuid4()
    try:
        with tx.conn.begin_nested():
            tx.run(
                "INSERT INTO role_bindings (id, workspace_id, membership_id, role_id, resource_id, created_by, created_at) "
                "VALUES (:id, app_workspace_id(), :m, :r, :res, :u, :now)",
                {
                    "id": binding_id,
                    "m": membership_id,
                    "r": role.id,
                    "res": _resource(tx, resource_id),
                    "u": ctx.user_id,
                    "now": now,
                },
            )
    except IntegrityError as exc:
        raise conflict("member already has this role binding") from exc
    audit.record(
        tx,
        action="member.role_granted",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="membership",
        target_id=membership_id,
        details={
            "role": role.key,
            "resource_id": None if resource_id is None else str(resource_id),
        },
        signer=signer(tx, settings, ctx.workspace_id),
    )
    return binding_id


def remove_binding(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    binding_id: uuid.UUID,
    meta: RequestMeta,
    now: datetime,
) -> None:
    ctx.require("members:manage")
    row = tx.one(
        "SELECT b.id, b.membership_id, r.key, r.id AS role_id, b.resource_id FROM role_bindings b "
        "JOIN roles r ON r.id = b.role_id WHERE b.id = :b",
        {"b": binding_id},
    )
    if row is None:
        raise not_found("role binding")
    rbac.assert_can_grant_role(ctx, row.key, rbac.role_permissions(tx, row.role_id))
    if row.key == "owner" and row.resource_id is None and _owner_count(tx) <= 1:
        raise policy("cannot remove the last owner")
    tx.run("DELETE FROM role_bindings WHERE id = :b", {"b": binding_id})
    audit.record(
        tx,
        action="member.role_revoked",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="membership",
        target_id=row.membership_id,
        details={"role": row.key},
        signer=signer(tx, settings, ctx.workspace_id),
    )


def list_roles(tx: Tx, ctx: rbac.WorkspaceContext) -> list[dict[str, Any]]:
    ctx.require("roles:read")
    rows = tx.all(
        "SELECT r.id, r.key, r.name, r.description, r.is_system, "
        "array_agg(rp.permission_key ORDER BY rp.permission_key) AS permissions "
        "FROM roles r JOIN role_permissions rp ON rp.role_id = r.id GROUP BY r.id ORDER BY r.created_at, r.key"
    )
    return [dict(r._mapping) for r in rows]


def list_permissions(tx: Tx) -> list[dict[str, Any]]:
    return [dict(r._mapping) for r in tx.all("SELECT * FROM permissions ORDER BY key")]


# ------------------------------------------------------------------ resources


def create_resource(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    *,
    type_: str,
    name: str,
    parent_id: uuid.UUID | None,
    meta: RequestMeta,
    now: datetime,
) -> uuid.UUID:
    ctx.require("resources:manage", parent_id)
    if type_ not in {"site", "zone"}:
        raise invalid("type: must be site or zone")
    if (type_ == "site") != (parent_id is None):
        raise invalid("parent_id: sites have no parent, zones need one")
    _resource(tx, parent_id)
    if not 1 <= len(name.strip()) <= 120:
        raise invalid("name: must be 1-120 characters")
    resource_id = uuid.uuid4()
    tx.run(
        "INSERT INTO resources (id, workspace_id, type, name, parent_id, created_at) "
        "VALUES (:id, app_workspace_id(), :t, :n, :p, :now)",
        {"id": resource_id, "t": type_, "n": name.strip(), "p": parent_id, "now": now},
    )
    audit.record(
        tx,
        action="resource.created",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="resource",
        target_id=resource_id,
        details={"type": type_, "name": name.strip()},
        signer=signer(tx, settings, ctx.workspace_id),
    )
    return resource_id


def list_resources(tx: Tx, ctx: rbac.WorkspaceContext) -> list[dict[str, Any]]:
    rows = tx.all("SELECT id, type, name, parent_id, created_at FROM resources ORDER BY type, name")
    return [dict(r._mapping) for r in rows if ctx.has("resources:read", r.id)]


# ------------------------------------------------------------------ invitations


def create_invitation(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    *,
    email: str,
    role_key: str,
    resource_id: uuid.UUID | None,
    meta: RequestMeta,
    now: datetime,
) -> tuple[uuid.UUID, str, datetime]:
    ctx.require("members:invite")
    normalized = normalize_email(email)
    role = _role(tx, role_key)
    rbac.assert_can_grant_role(ctx, role.key, rbac.role_permissions(tx, role.id))
    if role.key == "owner":
        raise policy("owners are added by granting the role to an existing member")
    existing = tx.one(
        "SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE u.email_normalized = :e",
        {"e": normalized},
    )
    if existing:
        raise conflict("this person is already a member")
    token = crypto.random_token(32)
    invitation_id = uuid.uuid4()
    expires = now + timedelta(hours=settings.invitation_ttl_hours)
    tx.run(
        "INSERT INTO invitations (id, workspace_id, email_normalized, role_id, resource_id, token_hash, "
        "invited_by, created_at, expires_at) VALUES (:id, app_workspace_id(), :e, :r, :res, :h, :u, :now, :exp)",
        {
            "id": invitation_id,
            "e": normalized,
            "r": role.id,
            "res": _resource(tx, resource_id),
            "h": token_hash(token),
            "u": ctx.user_id,
            "now": now,
            "exp": expires,
        },
    )
    audit.record(
        tx,
        action="invitation.created",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="invitation",
        target_id=invitation_id,
        details={"email": normalized, "role": role.key},
        signer=signer(tx, settings, ctx.workspace_id),
    )
    return invitation_id, token, expires


def list_invitations(tx: Tx, ctx: rbac.WorkspaceContext, now: datetime) -> list[dict[str, Any]]:
    ctx.require("members:invite")
    rows = tx.all(
        "SELECT i.id, i.email_normalized AS email, r.key AS role, i.resource_id, i.created_at, i.expires_at, "
        "i.accepted_at, i.revoked_at FROM invitations i JOIN roles r ON r.id = i.role_id ORDER BY i.created_at DESC"
    )
    out = []
    for r in rows:
        state = (
            "accepted"
            if r.accepted_at
            else "revoked"
            if r.revoked_at
            else "expired"
            if r.expires_at <= now
            else "pending"
        )
        out.append({**dict(r._mapping), "state": state})
    return out


def revoke_invitation(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    invitation_id: uuid.UUID,
    meta: RequestMeta,
    now: datetime,
) -> None:
    ctx.require("members:invite")
    if (
        tx.run(
            "UPDATE invitations SET revoked_at = :now WHERE id = :i AND accepted_at IS NULL AND revoked_at IS NULL",
            {"now": now, "i": invitation_id},
        )
        != 1
    ):
        raise not_found("pending invitation")
    audit.record(
        tx,
        action="invitation.revoked",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="invitation",
        target_id=invitation_id,
        signer=signer(tx, settings, ctx.workspace_id),
    )


def _invitation(tx: Tx, token: str, now: datetime) -> Any:
    row = tx.one("SELECT * FROM auth_resolve_invitation(:h)", {"h": token_hash(token)})
    if row is None:
        raise not_found("invitation")
    if row.revoked_at is not None:
        raise gone("invitation was revoked")
    if row.accepted_at is not None:
        raise gone("invitation was already used")
    if row.expires_at <= now:
        raise gone("invitation expired")
    return row


def preview_invitation(tx: Tx, token: str, now: datetime) -> dict[str, Any]:
    row = _invitation(tx, token, now)
    local, _, domain = row.email_normalized.partition("@")
    return {
        "workspace_name": row.workspace_name,
        "workspace_slug": row.workspace_slug,
        "role": row.role_key,
        "role_name": row.role_name,
        "expires_at": row.expires_at,
        "email_hint": f"{local[:2]}***@{domain}",
    }


def accept_invitation(
    tx: Tx,
    settings: Settings,
    *,
    token: str,
    user_id: uuid.UUID,
    meta: RequestMeta,
    now: datetime,
) -> uuid.UUID:
    row = _invitation(tx, token, now)
    email = tx.scalar("SELECT email_normalized FROM users WHERE id = :u", {"u": user_id})
    if email != row.email_normalized:
        raise forbidden("this invitation was sent to a different email address")
    tx.enter_workspace(row.workspace_id)
    if tx.one("SELECT 1 FROM memberships WHERE user_id = :u", {"u": user_id}):
        raise conflict("already a member of this workspace")
    if (
        tx.run(
            "UPDATE invitations SET accepted_at = :now, accepted_by = :u WHERE id = :i AND accepted_at IS NULL",
            {"now": now, "u": user_id, "i": row.id},
        )
        != 1
    ):
        raise gone("invitation was already used")
    membership_id = uuid.uuid4()
    tx.run(
        "INSERT INTO memberships (id, workspace_id, user_id, status, created_at, updated_at) "
        "VALUES (:id, :w, :u, 'active', :now, :now)",
        {"id": membership_id, "w": row.workspace_id, "u": user_id, "now": now},
    )
    role_id = tx.scalar("SELECT id FROM roles WHERE key = :k", {"k": row.role_key})
    tx.run(
        "INSERT INTO role_bindings (id, workspace_id, membership_id, role_id, resource_id, created_by, created_at) "
        "VALUES (:id, :w, :m, :r, :res, :u, :now)",
        {
            "id": uuid.uuid4(),
            "w": row.workspace_id,
            "m": membership_id,
            "r": role_id,
            "res": row.resource_id,
            "u": user_id,
            "now": now,
        },
    )
    audit.record(
        tx,
        action="invitation.accepted",
        meta=meta,
        now=now,
        workspace_id=row.workspace_id,
        actor_user_id=user_id,
        target_type="membership",
        target_id=membership_id,
        details={"invitation_id": str(row.id), "role": row.role_key},
        signer=signer(tx, settings, row.workspace_id),
    )
    return uuid.UUID(str(row.workspace_id))
