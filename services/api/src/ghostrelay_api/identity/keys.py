"""Workspace signing keys (Ed25519), wrapped at rest with AES-256-GCM under the KEK (ADR 0020)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING

from ghostrelay_api.identity import crypto
from ghostrelay_api.identity.errors import ApiError

if TYPE_CHECKING:
    from datetime import datetime

    from ghostrelay_api.identity.db import Tx


@dataclass(frozen=True)
class SigningKey:
    key_id: uuid.UUID
    private_key: bytes
    public_key: bytes


def create_workspace_key(tx: Tx, workspace_id: uuid.UUID, kek: bytes, now: datetime) -> uuid.UUID:
    key_id = uuid.uuid4()
    private, public = crypto.generate_signing_key()
    nonce, ciphertext = crypto.wrap_private_key(kek, private, (str(workspace_id), str(key_id)))
    tx.run(
        "INSERT INTO workspace_keys (id, workspace_id, public_key, private_key_ciphertext, "
        "private_key_nonce, status, created_at) VALUES (:id, :w, :pub, :ct, :n, 'active', :now)",
        {"id": key_id, "w": workspace_id, "pub": public, "ct": ciphertext, "n": nonce, "now": now},
    )
    return key_id


def active_signing_key(tx: Tx, workspace_id: uuid.UUID, kek: bytes) -> SigningKey:
    row = tx.one(
        "SELECT id, public_key, private_key_ciphertext, private_key_nonce FROM workspace_keys "
        "WHERE workspace_id = :w AND status = 'active'",
        {"w": workspace_id},
    )
    if row is None:
        raise ApiError(
            500, "Internal", "Internal Server Error", "workspace has no active signing key"
        )
    private = crypto.unwrap_private_key(
        kek,
        bytes(row.private_key_nonce),
        bytes(row.private_key_ciphertext),
        (str(workspace_id), str(row.id)),
    )
    return SigningKey(row.id, private, bytes(row.public_key))


def rotate_workspace_key(tx: Tx, workspace_id: uuid.UUID, kek: bytes, now: datetime) -> uuid.UUID:
    tx.run(
        "UPDATE workspace_keys SET status = 'retired', retired_at = :now WHERE workspace_id = :w AND status = 'active'",
        {"w": workspace_id, "now": now},
    )
    return create_workspace_key(tx, workspace_id, kek, now)


def public_keys(tx: Tx, workspace_id: uuid.UUID) -> dict[uuid.UUID, bytes]:
    return {
        row.id: bytes(row.public_key)
        for row in tx.all(
            "SELECT id, public_key FROM workspace_keys WHERE workspace_id = :w", {"w": workspace_id}
        )
    }
