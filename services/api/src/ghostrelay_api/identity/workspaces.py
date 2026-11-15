"""Workspace creation, onboarding state and the per-request membership context."""

from __future__ import annotations

import re
import uuid
from typing import TYPE_CHECKING, Any

from sqlalchemy.exc import IntegrityError

from ghostrelay_api.identity import audit, keys, rbac
from ghostrelay_api.identity.errors import conflict, invalid, not_found

if TYPE_CHECKING:
    from datetime import datetime

    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx

_SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$")


def load_context(tx: Tx, user_id: uuid.UUID, workspace_id: uuid.UUID) -> rbac.WorkspaceContext:
    """Enter the workspace and return the caller's context. Non-members get 404, never 403."""
    tx.enter_workspace(workspace_id)
    row = tx.one(
        "SELECT m.id, m.status, w.status AS ws_status FROM memberships m "
        "JOIN workspaces w ON w.id = m.workspace_id WHERE m.workspace_id = :w AND m.user_id = :u",
        {"w": workspace_id, "u": user_id},
    )
    if row is None or row.status != "active" or row.ws_status != "active":
        tx.enter_workspace(None)
        raise not_found("workspace")
    roles, grants = rbac.load_grants(tx, row.id)
    return rbac.WorkspaceContext(workspace_id, row.id, user_id, roles, grants, tx)


def signer(tx: Tx, settings: Settings, workspace_id: uuid.UUID) -> keys.SigningKey:
    return keys.active_signing_key(tx, workspace_id, settings.kek_bytes())


def create_workspace(
    tx: Tx,
    settings: Settings,
    *,
    user_id: uuid.UUID,
    name: str,
    slug: str,
    meta: RequestMeta,
    now: datetime,
) -> uuid.UUID:
    slug = slug.strip().lower()
    if not _SLUG.fullmatch(slug):
        raise invalid(
            "slug: 3-40 lowercase letters, digits or hyphens, not starting or ending with '-'"
        )
    name = name.strip()
    if not 1 <= len(name) <= 120:
        raise invalid("name: must be 1-120 characters")
    workspace_id = uuid.uuid4()
    tx.enter_workspace(workspace_id)
    try:
        with tx.conn.begin_nested():
            tx.run(
                "INSERT INTO workspaces (id, slug, name, created_by, created_at) VALUES (:id, :s, :n, :u, :now)",
                {"id": workspace_id, "s": slug, "n": name, "u": user_id, "now": now},
            )
    except IntegrityError as exc:
        raise conflict("slug is already taken") from exc
    keys.create_workspace_key(tx, workspace_id, settings.kek_bytes(), now)
    role_ids = rbac.seed_system_roles(tx, workspace_id)
    membership_id = uuid.uuid4()
    tx.run(
        "INSERT INTO memberships (id, workspace_id, user_id, status, created_at, updated_at) "
        "VALUES (:id, :w, :u, 'active', :now, :now)",
        {"id": membership_id, "w": workspace_id, "u": user_id, "now": now},
    )
    tx.run(
        "INSERT INTO role_bindings (id, workspace_id, membership_id, role_id, created_by, created_at) "
        "VALUES (:id, :w, :m, :r, :u, :now)",
        {
            "id": uuid.uuid4(),
            "w": workspace_id,
            "m": membership_id,
            "r": role_ids["owner"],
            "u": user_id,
            "now": now,
        },
    )
    audit.record(
        tx,
        action="workspace.created",
        meta=meta,
        now=now,
        workspace_id=workspace_id,
        actor_user_id=user_id,
        target_type="workspace",
        target_id=workspace_id,
        details={"slug": slug, "name": name},
        signer=signer(tx, settings, workspace_id),
    )
    return workspace_id


def list_my_workspaces(tx: Tx, user_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = tx.all(
        "SELECT w.id, w.slug, w.name, w.created_at, m.id AS membership_id FROM workspaces w "
        "JOIN memberships m ON m.workspace_id = w.id WHERE m.user_id = :u AND m.status = 'active' "
        "AND w.status = 'active' ORDER BY w.name",
        {"u": user_id},
    )
    return [dict(r._mapping) for r in rows]


def get_workspace(tx: Tx, ctx: rbac.WorkspaceContext) -> dict[str, Any]:
    row = tx.one(
        "SELECT id, slug, name, status, offline_grant_ttl_seconds, revocation_epoch, created_at "
        "FROM workspaces WHERE id = :w",
        {"w": ctx.workspace_id},
    )
    if row is None:
        raise not_found("workspace")
    return {
        **dict(row._mapping),
        "my_roles": sorted(ctx.role_keys),
        "my_permissions": sorted(ctx.workspace_permissions),
        "my_scoped_permissions": sorted(
            f"{g.permission}@{g.resource_id}" for g in ctx.grants if g.resource_id is not None
        ),
    }


def update_workspace(
    tx: Tx,
    settings: Settings,
    ctx: rbac.WorkspaceContext,
    *,
    name: str | None,
    ttl: int | None,
    meta: RequestMeta,
    now: datetime,
) -> None:
    ctx.require("workspace:manage")
    changes: dict[str, Any] = {}
    if name is not None:
        if not 1 <= len(name.strip()) <= 120:
            raise invalid("name: must be 1-120 characters")
        changes["name"] = name.strip()
    if ttl is not None:
        if not 300 <= ttl <= 604_800:
            raise invalid("offline_grant_ttl_seconds: must be between 300 and 604800")
        changes["offline_grant_ttl_seconds"] = ttl
    if not changes:
        return
    sets = ", ".join(f"{k} = :{k}" for k in changes)
    tx.run(f"UPDATE workspaces SET {sets} WHERE id = :w", {**changes, "w": ctx.workspace_id})  # noqa: S608 - keys are fixed identifiers
    audit.record(
        tx,
        action="workspace.updated",
        meta=meta,
        now=now,
        workspace_id=ctx.workspace_id,
        actor_user_id=ctx.user_id,
        target_type="workspace",
        target_id=ctx.workspace_id,
        details=changes,
        signer=signer(tx, settings, ctx.workspace_id),
    )


def onboarding(tx: Tx, ctx: rbac.WorkspaceContext) -> dict[str, Any]:
    counts = tx.one(
        """
        SELECT
          (SELECT count(*) FROM devices WHERE user_id = :u AND status = 'trusted') AS my_trusted_devices,
          (SELECT count(*) FROM memberships) AS members,
          (SELECT count(*) FROM invitations WHERE revoked_at IS NULL) AS invitations,
          (SELECT count(*) FROM resources) AS resources
        """,
        {"u": ctx.user_id},
    )
    assert counts is not None  # noqa: S101 - aggregate query always returns a row
    steps = [
        {"key": "workspace", "title": "Create the workspace", "done": True},
        {"key": "device", "title": "Enroll this device", "done": counts.my_trusted_devices > 0},
        {"key": "site", "title": "Add a first site", "done": counts.resources > 0},
        {
            "key": "invite",
            "title": "Invite a teammate",
            "done": counts.members > 1 or counts.invitations > 0,
        },
    ]
    return {"steps": steps, "complete": all(s["done"] for s in steps)}
