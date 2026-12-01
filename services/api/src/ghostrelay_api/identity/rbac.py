"""Role-based, resource-scoped permissions.

Rules
- A workspace-wide binding (resource_id NULL) grants every permission of its role everywhere.
- A resource-scoped binding grants the role's resource-scoped permissions on that resource and its
  descendants, plus the role's non-scoped permissions of risk tier < 2 workspace-wide (so a field
  worker bound to a zone can still read the workspace and enroll devices). Tier >= 2 permissions
  (management, approvals) always require a workspace-wide binding.
- Nobody can grant a role containing permissions they do not hold workspace-wide, and only owners
  can grant the owner role (privilege escalation guard).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from ghostrelay_api.identity.errors import forbidden

if TYPE_CHECKING:
    from ghostrelay_api.identity.db import Tx

WORKSPACE_READ = "workspace:read"

SYSTEM_ROLES: dict[str, tuple[str, str, tuple[str, ...]]] = {
    "owner": (
        "Owner",
        "Full control including workspace settings and owner assignment",
        (
            "workspace:read",
            "workspace:manage",
            "members:read",
            "members:invite",
            "members:manage",
            "roles:read",
            "resources:read",
            "resources:manage",
            "devices:read",
            "devices:enroll",
            "devices:approve",
            "devices:manage",
            "grants:issue_offline",
            "audit:read",
            "tasks:read",
            "tasks:write",
            "twin:read",
            "blobs:read",
            "blobs:write",
            "sync:replicate",
            "approvals:grant",
            "kb:read",
            "kb:read_restricted",
            "kb:write",
            "kb:manage",
            "kb:download",
        ),
    ),
    "admin": (
        "Administrator",
        "Manage members, devices and resources",
        (
            "workspace:read",
            "members:read",
            "members:invite",
            "members:manage",
            "roles:read",
            "resources:read",
            "resources:manage",
            "devices:read",
            "devices:enroll",
            "devices:approve",
            "devices:manage",
            "grants:issue_offline",
            "audit:read",
            "tasks:read",
            "tasks:write",
            "twin:read",
            "blobs:read",
            "blobs:write",
            "sync:replicate",
            "kb:read",
            "kb:read_restricted",
            "kb:write",
            "kb:manage",
            "kb:download",
        ),
    ),
    "operator": (
        "Operator",
        "Run operations and approve consequential actions",
        (
            "workspace:read",
            "members:read",
            "roles:read",
            "resources:read",
            "resources:manage",
            "devices:read",
            "devices:enroll",
            "grants:issue_offline",
            "tasks:read",
            "tasks:write",
            "twin:read",
            "blobs:read",
            "blobs:write",
            "sync:replicate",
            "approvals:grant",
            "kb:read",
            "kb:read_restricted",
            "kb:write",
            "kb:download",
        ),
    ),
    "field": (
        "Field worker",
        "Work tasks offline on enrolled devices",
        (
            "workspace:read",
            "resources:read",
            "devices:enroll",
            "grants:issue_offline",
            "tasks:read",
            "tasks:write",
            "twin:read",
            "blobs:read",
            "blobs:write",
            "sync:replicate",
            "kb:read",
            "kb:download",
        ),
    ),
    "viewer": (
        "Viewer",
        "Read-only access",
        (
            "workspace:read",
            "members:read",
            "roles:read",
            "resources:read",
            "tasks:read",
            "twin:read",
            "blobs:read",
            "kb:read",
        ),
    ),
    "auditor": (
        "Auditor",
        "Read-only access including the audit history",
        (
            "workspace:read",
            "members:read",
            "roles:read",
            "resources:read",
            "devices:read",
            "audit:read",
            "tasks:read",
            "twin:read",
            "blobs:read",
            "kb:read",
            "kb:read_restricted",
        ),
    ),
}


@dataclass(frozen=True)
class Grant:
    permission: str
    resource_id: uuid.UUID | None  # None = workspace-wide


@dataclass
class WorkspaceContext:
    workspace_id: uuid.UUID
    membership_id: uuid.UUID
    user_id: uuid.UUID
    role_keys: frozenset[str]
    grants: frozenset[Grant]
    _tx: Tx = field(repr=False)

    @property
    def workspace_permissions(self) -> frozenset[str]:
        return frozenset(g.permission for g in self.grants if g.resource_id is None)

    def has(self, permission: str, resource_id: uuid.UUID | None = None) -> bool:
        if permission in self.workspace_permissions:
            return True
        if resource_id is None:
            return False
        scoped = {
            g.resource_id for g in self.grants if g.permission == permission and g.resource_id
        }
        if not scoped:
            return False
        ancestors = {
            row[0]
            for row in self._tx.all(
                """
                WITH RECURSIVE anc AS (
                  SELECT id, parent_id FROM resources WHERE id = :rid
                  UNION ALL
                  SELECT r.id, r.parent_id FROM resources r JOIN anc ON r.id = anc.parent_id
                ) SELECT id FROM anc
                """,
                {"rid": resource_id},
            )
        }
        return bool(scoped & ancestors)

    def require(self, permission: str, resource_id: uuid.UUID | None = None) -> None:
        if not self.has(permission, resource_id):
            raise forbidden(f"requires {permission}")


def load_grants(tx: Tx, membership_id: uuid.UUID) -> tuple[frozenset[str], frozenset[Grant]]:
    rows = tx.all(
        """
        SELECT r.key AS role_key, b.resource_id, p.key AS perm, p.resource_scoped, p.risk_tier
        FROM role_bindings b
        JOIN roles r ON r.workspace_id = b.workspace_id AND r.id = b.role_id
        JOIN role_permissions rp ON rp.role_id = r.id
        JOIN permissions p ON p.key = rp.permission_key
        WHERE b.membership_id = :mid
        """,
        {"mid": membership_id},
    )
    roles: set[str] = set()
    grants: set[Grant] = set()
    for row in rows:
        roles.add(row.role_key)
        if row.resource_id is None:
            grants.add(Grant(row.perm, None))
        elif row.resource_scoped:
            grants.add(Grant(row.perm, row.resource_id))
        elif row.risk_tier < 2:
            grants.add(Grant(row.perm, None))
    return frozenset(roles), frozenset(grants)


def role_permissions(tx: Tx, role_id: uuid.UUID) -> frozenset[str]:
    return frozenset(
        r[0]
        for r in tx.all(
            "SELECT permission_key FROM role_permissions WHERE role_id = :r", {"r": role_id}
        )
    )


def assert_can_grant_role(ctx: WorkspaceContext, role_key: str, role_perms: frozenset[str]) -> None:
    if role_key == "owner" and "owner" not in ctx.role_keys:
        raise forbidden("only owners can grant the owner role")
    missing = role_perms - ctx.workspace_permissions
    if missing:
        raise forbidden(
            "cannot grant a role with permissions you do not hold: " + ", ".join(sorted(missing))
        )


def seed_system_roles(tx: Tx, workspace_id: uuid.UUID) -> dict[str, uuid.UUID]:
    ids: dict[str, uuid.UUID] = {}
    for key, (name, description, perms) in SYSTEM_ROLES.items():
        role_id = uuid.uuid4()
        ids[key] = role_id
        tx.run(
            "INSERT INTO roles (id, workspace_id, key, name, description, is_system) "
            "VALUES (:id, :w, :k, :n, :d, true)",
            {"id": role_id, "w": workspace_id, "k": key, "n": name, "d": description},
        )
        for perm in perms:
            tx.run(
                "INSERT INTO role_permissions (workspace_id, role_id, permission_key) VALUES (:w, :r, :p)",
                {"w": workspace_id, "r": role_id, "p": perm},
            )
    return ids
