"""Append-only, hash-chained, signed audit history (ADR 0020, decision 2).

Each workspace has its own chain (`ws:<id>`); account events without a workspace use `global`.
hash_n = SHA-256(TAG || canonical(event_n including prev_hash)). Workspace events are signed with the
workspace key. The table rejects UPDATE/DELETE via trigger, and the app role has only SELECT/INSERT.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, Literal

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import JSONB

from ghostrelay_api.identity import crypto
from ghostrelay_api.identity.keys import SigningKey

if TYPE_CHECKING:
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx

Outcome = Literal["success", "denied", "failure"]


def chain_for(workspace_id: uuid.UUID | None) -> str:
    return "global" if workspace_id is None else f"ws:{workspace_id}"


def _iso(ts: datetime) -> str:
    return ts.astimezone(UTC).isoformat(timespec="microseconds")


def _body(row: dict[str, Any]) -> bytes:
    return crypto.canonical_json(
        {
            "chain": row["chain"],
            "seq": row["seq"],
            "prev": None if row["prev_hash"] is None else crypto.b64u(bytes(row["prev_hash"])),
            "ws": None if row["workspace_id"] is None else str(row["workspace_id"]),
            "actor_user": None if row["actor_user_id"] is None else str(row["actor_user_id"]),
            "actor_device": None if row["actor_device_id"] is None else str(row["actor_device_id"]),
            "action": row["action"],
            "target_type": row["target_type"],
            "target_id": row["target_id"],
            "outcome": row["outcome"],
            "ip": row["ip"],
            "ua": row["user_agent"],
            "request_id": row["request_id"],
            "details": row["details"],
            "created_at": _iso(row["created_at"]),
        }
    )


def record(
    tx: Tx,
    *,
    action: str,
    meta: RequestMeta,
    now: datetime,
    workspace_id: uuid.UUID | None = None,
    actor_user_id: uuid.UUID | None = None,
    actor_device_id: uuid.UUID | None = None,
    target_type: str | None = None,
    target_id: str | uuid.UUID | None = None,
    outcome: Outcome = "success",
    details: dict[str, Any] | None = None,
    signer: SigningKey | None = None,
) -> int:
    chain = chain_for(workspace_id)
    tx.run("SELECT pg_advisory_xact_lock(hashtextextended(:c, 0))", {"c": chain})
    head = tx.one("SELECT seq, hash FROM audit_chain_head(:c)", {"c": chain})
    seq = 1 if head is None else int(head.seq) + 1
    row: dict[str, Any] = {
        "chain": chain,
        "seq": seq,
        "prev_hash": None if head is None else bytes(head.hash),
        "workspace_id": workspace_id,
        "actor_user_id": actor_user_id,
        "actor_device_id": actor_device_id,
        "action": action,
        "target_type": target_type,
        "target_id": None if target_id is None else str(target_id),
        "outcome": outcome,
        "ip": meta.ip,
        "user_agent": (meta.user_agent or "")[:300] or None,
        "request_id": meta.request_id,
        "details": details or {},
        "created_at": now,
    }
    digest = crypto.sha256(crypto.TAG_AUDIT + _body(row))
    signature = (
        None if signer is None else crypto.sign(signer.private_key, crypto.TAG_AUDIT, digest)
    )
    stmt = text(
        "INSERT INTO audit_events (workspace_id, chain, seq, actor_user_id, actor_device_id, action, "
        "target_type, target_id, outcome, ip, user_agent, request_id, details, created_at, prev_hash, "
        "hash, key_id, signature) VALUES (:workspace_id, :chain, :seq, :actor_user_id, :actor_device_id, "
        ":action, :target_type, :target_id, :outcome, :ip, :user_agent, :request_id, :details, "
        ":created_at, :prev_hash, :hash, :key_id, :signature)"
    ).bindparams(bindparam("details", type_=JSONB))
    tx.conn.execute(
        stmt,
        {
            **row,
            "hash": digest,
            "key_id": None if signer is None else signer.key_id,
            "signature": signature,
        },
    )
    return seq


@dataclass(frozen=True)
class ChainReport:
    ok: bool
    events: int
    head_seq: int | None
    problems: list[str]


def verify_chain(
    tx: Tx, workspace_id: uuid.UUID, public_keys: dict[uuid.UUID, bytes]
) -> ChainReport:
    rows = tx.all(
        "SELECT * FROM audit_events WHERE chain = :c ORDER BY seq", {"c": chain_for(workspace_id)}
    )
    problems: list[str] = []
    prev: bytes | None = None
    for index, row in enumerate(rows, start=1):
        data = dict(row._mapping)
        if data["seq"] != index:
            problems.append(f"seq {data['seq']}: gap (expected {index})")
        stored_prev = None if data["prev_hash"] is None else bytes(data["prev_hash"])
        if stored_prev != prev:
            problems.append(f"seq {data['seq']}: prev_hash does not link to previous event")
        digest = crypto.sha256(crypto.TAG_AUDIT + _body(data))
        if digest != bytes(data["hash"]):
            problems.append(f"seq {data['seq']}: content hash mismatch (event modified)")
        key = public_keys.get(data["key_id"]) if data["key_id"] else None
        if key is None or data["signature"] is None:
            problems.append(f"seq {data['seq']}: missing workspace signature")
        elif not crypto.verify(
            key, crypto.TAG_AUDIT, bytes(data["hash"]), bytes(data["signature"])
        ):
            problems.append(f"seq {data['seq']}: invalid signature")
        prev = bytes(data["hash"])
    head = rows[-1].seq if rows else None
    return ChainReport(not problems, len(rows), head, problems)
