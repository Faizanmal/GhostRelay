"""Tenant-scoped synchronization subjects and per-device NATS permissions.

Subjects: gr.ws.<workspaceId>.events.<stream...>          workspace-wide replicated events
          gr.ws.<workspaceId>.devices.<deviceId>.<...>   device inbox / outbox
A device may only use subjects inside the workspace of its verified offline grant, and only with the
`sync:replicate` capability.
"""

from __future__ import annotations

import re
import uuid
from typing import Any

_TOKEN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
SYNC_CAPABILITY = "sync:replicate"


class SyncScopeError(PermissionError):
    pass


def _uuid(value: str) -> str:
    try:
        return str(uuid.UUID(value))
    except ValueError as exc:
        raise SyncScopeError("invalid identifier") from exc


def workspace_subject(workspace_id: str, *tokens: str) -> str:
    for token in tokens:
        if not _TOKEN.fullmatch(token):
            raise SyncScopeError("subject tokens must be plain identifiers (no wildcards or dots)")
    return ".".join(["gr", "ws", _uuid(workspace_id), *tokens])


def check_subject(grant_payload: dict[str, Any], subject: str, *, publish: bool) -> None:
    """Raise unless the verified grant allows this subject. Call only after `verify_grant` succeeded."""
    if SYNC_CAPABILITY not in grant_payload.get("caps", []):
        raise SyncScopeError("grant lacks sync:replicate")
    workspace = _uuid(str(grant_payload["iss"]))
    device = _uuid(str(grant_payload["dev"]))
    parts = subject.split(".")
    if any(p in {"*", ">"} or p == "" for p in parts):
        raise SyncScopeError("wildcards are not allowed in concrete subjects")
    if parts[:3] != ["gr", "ws", workspace]:
        raise SyncScopeError("subject belongs to another workspace")
    area = parts[3] if len(parts) > 3 else ""
    if area == "events" and len(parts) > 4:
        return
    if area == "devices" and len(parts) > 5:
        if publish and parts[4] != device:
            raise SyncScopeError("devices may only publish to their own device subjects")
        if not publish and parts[4] != device:
            raise SyncScopeError("devices may only subscribe to their own inbox")
        return
    raise SyncScopeError("subject is outside the replication namespace")


def nats_permissions(grant_payload: dict[str, Any]) -> dict[str, Any]:
    """NATS user permissions for a device (for an auth callout or decentralized JWT issuer)."""
    if SYNC_CAPABILITY not in grant_payload.get("caps", []):
        return {"publish": {"deny": [">"]}, "subscribe": {"deny": [">"]}}
    workspace = _uuid(str(grant_payload["iss"]))
    device = _uuid(str(grant_payload["dev"]))
    return {
        "publish": {
            "allow": [f"gr.ws.{workspace}.events.>", f"gr.ws.{workspace}.devices.{device}.>"]
        },
        "subscribe": {
            "allow": [
                f"gr.ws.{workspace}.events.>",
                f"gr.ws.{workspace}.devices.{device}.>",
                "_INBOX.>",
            ]
        },
        "expires": int(grant_payload["exp"]),
    }
