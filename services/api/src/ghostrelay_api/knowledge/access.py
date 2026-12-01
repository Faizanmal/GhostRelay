"""Document-level authorization for the Knowledge Hub (spec R3.3).

Permissions (see migration 0003):

* `kb:read` / `kb:read_restricted`: read general / restricted documents. Both may be granted
  workspace-wide or on a site/zone. A resource grant covers that resource and its descendants.
* A document with no `resource_id` is workspace-level: only workspace-wide grants reach it.
* Deny by default. Unreadable documents are reported as 404, never 403, so existence is not leaked.

The filter is applied in SQL for every retrieval leg, on top of tenant RLS, so inaccessible text
never leaves the database and cannot reach a prompt.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from ghostrelay_api.identity.errors import forbidden

if TYPE_CHECKING:
    from ghostrelay_api.identity.db import Tx
    from ghostrelay_api.identity.rbac import WorkspaceContext

READ = "kb:read"
READ_RESTRICTED = "kb:read_restricted"


@dataclass(frozen=True)
class Access:
    general_all: bool
    general_resources: tuple[str, ...]
    restricted_all: bool
    restricted_resources: tuple[str, ...]

    def can_read(self, classification: str, resource_id: uuid.UUID | str | None) -> bool:
        all_, scoped = (
            (self.restricted_all, self.restricted_resources)
            if classification == "restricted"
            else (self.general_all, self.general_resources)
        )
        return all_ or (resource_id is not None and str(resource_id) in scoped)

    @property
    def any(self) -> bool:
        return (
            self.general_all
            or self.restricted_all
            or bool(self.general_resources or self.restricted_resources)
        )

    def sql(self, alias: str = "d") -> tuple[str, dict[str, Any]]:
        cond = (
            f"({alias}.status = 'active' AND ("
            f"({alias}.classification = 'general' AND (:acc_ga OR {alias}.resource_id::text = ANY(CAST(:acc_gr AS text[]))))"
            f" OR ({alias}.classification = 'restricted' AND (:acc_ra OR {alias}.resource_id::text = ANY(CAST(:acc_rr AS text[]))))"
            "))"
        )
        return cond, {
            "acc_ga": self.general_all,
            "acc_gr": list(self.general_resources),
            "acc_ra": self.restricted_all,
            "acc_rr": list(self.restricted_resources),
        }


def _descendants(tx: Tx, resource_ids: set[uuid.UUID]) -> tuple[str, ...]:
    if not resource_ids:
        return ()
    rows = tx.all(
        """
        WITH RECURSIVE tree AS (
          SELECT id FROM resources WHERE id::text = ANY(CAST(:ids AS text[]))
          UNION
          SELECT r.id FROM resources r JOIN tree t ON r.parent_id = t.id
        ) SELECT id FROM tree
        """,
        {"ids": [str(r) for r in resource_ids]},
    )
    return tuple(sorted(str(r[0]) for r in rows))


def load_access(tx: Tx, ctx: WorkspaceContext) -> Access:
    def scoped(permission: str) -> set[uuid.UUID]:
        return {g.resource_id for g in ctx.grants if g.permission == permission and g.resource_id}

    perms = ctx.workspace_permissions
    ga, ra = READ in perms, READ_RESTRICTED in perms
    return Access(
        general_all=ga,
        general_resources=() if ga else _descendants(tx, scoped(READ)),
        restricted_all=ra,
        restricted_resources=() if ra else _descendants(tx, scoped(READ_RESTRICTED)),
    )


def require_any_read(access: Access) -> None:
    if not access.any:
        raise forbidden("requires kb:read")


def require_write(
    ctx: WorkspaceContext, access: Access, classification: str, resource_id: uuid.UUID | None
) -> None:
    """Writing needs `kb:write` on the target and the ability to read what is written."""
    ctx.require("kb:write", resource_id)
    if not access.can_read(classification, resource_id):
        raise forbidden(
            f"writing {classification} documents requires kb:read{'_restricted' if classification == 'restricted' else ''}"
        )
