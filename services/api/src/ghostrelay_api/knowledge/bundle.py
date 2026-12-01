"""Offline knowledge collections (spec: optional offline search for downloaded collections).

A user with `kb:download` explicitly requests one named collection. The hub exports only documents
the caller may read AND may download (resource scoped), as a manifest signed with the workspace
Ed25519 key. The offline client verifies signature and expiry before indexing. Expiry equals the
workspace offline-grant TTL, so offline access lapses on the same schedule as other offline authority.

Signed data contains no floats (architecture invariant 7): embeddings are int8-quantised.
Limit (documented): a downloaded bundle cannot be revoked remotely; expiry bounds the exposure.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

from ghostrelay_api.identity import crypto, workspaces
from ghostrelay_api.identity.errors import forbidden, not_found
from ghostrelay_api.knowledge import store
from ghostrelay_api.knowledge.chunking import CHUNKER_VERSION
from ghostrelay_api.knowledge.schemas import (
    BundleChunk,
    BundleDocument,
    BundleManifest,
    SignedBundle,
)

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx
    from ghostrelay_api.identity.rbac import WorkspaceContext
    from ghostrelay_api.knowledge.access import Access
    from ghostrelay_api.knowledge.embeddings import EmbeddingInfo

TAG_BUNDLE = b"ghostrelay/kb-bundle/v1\x00"
MAX_DOCUMENTS = 500
MAX_CHUNKS = 20_000
SCALE = 127


def quantize(vec: list[float]) -> list[int]:
    return [max(-SCALE, min(SCALE, round(x * SCALE))) for x in vec]


def _parse_vector(text: str) -> list[float]:
    return [float(x) for x in text.strip("[]").split(",") if x]


def build_bundle(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    info: EmbeddingInfo,
    collection: str,
    *,
    include_embeddings: bool,
    meta: RequestMeta,
    now: datetime,
) -> SignedBundle:
    cond, params = access.sql("d")
    docs = tx.all(
        "SELECT d.id, d.title, d.doc_type, d.classification, d.resource_id, d.tags, d.updated_at, "  # noqa: S608 - cond is a fixed fragment
        "d.current_version, v.id AS vid, v.content_sha256 FROM kb_documents d "
        "JOIN kb_document_versions v ON v.document_id = d.id AND v.version = d.current_version "
        f"WHERE d.collection = :c AND d.current_version > 0 AND {cond} ORDER BY d.id LIMIT :n",
        {**params, "c": collection, "n": MAX_DOCUMENTS + 1},
    )
    allowed = [d for d in docs if ctx.has("kb:download", d.resource_id)]
    if not allowed:
        if docs:
            raise forbidden("requires kb:download for this collection")
        raise not_found("collection")
    if len(allowed) > MAX_DOCUMENTS:
        raise forbidden(f"collection has more than {MAX_DOCUMENTS} documents; split it")
    out: list[BundleDocument] = []
    total_chunks = 0
    for d in allowed:
        rows = tx.all(
            "SELECT id, ordinal, heading, start_char, end_char, text, "
            "CASE WHEN embed_model = :m THEN embedding::text END AS emb "
            "FROM kb_chunks WHERE version_id = :v ORDER BY ordinal",
            {"v": d.vid, "m": info.model_id},
        )
        total_chunks += len(rows)
        if total_chunks > MAX_CHUNKS:
            raise forbidden("collection is too large for an offline bundle; split it")
        out.append(
            BundleDocument(
                id=d.id,
                title=d.title,
                doc_type=d.doc_type,
                classification=d.classification,
                version=d.current_version,
                content_sha256=bytes(d.content_sha256).hex(),
                tags=list(d.tags),
                updated_at=d.updated_at,
                chunks=[
                    BundleChunk(
                        id=r.id,
                        ordinal=r.ordinal,
                        heading=r.heading,
                        start_char=r.start_char,
                        end_char=r.end_char,
                        text=r.text,
                        embedding_q=quantize(_parse_vector(r.emb))
                        if include_embeddings and r.emb
                        else None,
                    )
                    for r in rows
                ],
            )
        )
    ttl = int(
        tx.scalar(
            "SELECT offline_grant_ttl_seconds FROM workspaces WHERE id = :w",
            {"w": ctx.workspace_id},
        )
    )
    manifest = BundleManifest(
        workspace_id=ctx.workspace_id,
        collection=collection,
        generated_at=now,
        expires_at=now + timedelta(seconds=ttl),
        generated_for=ctx.user_id,
        embedding_model=info.model_id if include_embeddings else None,
        embedding_dim=info.dim if include_embeddings else None,
        chunker=CHUNKER_VERSION,
        documents=out,
    )
    manifest_json = json.dumps(
        manifest.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), ensure_ascii=False
    )
    body = manifest_json.encode("utf-8")
    key = workspaces.signer(tx, settings, ctx.workspace_id)
    signature = crypto.sign(key.private_key, TAG_BUNDLE, body)
    store.audit_event(
        tx,
        settings,
        ctx,
        workspace_id=ctx.workspace_id,
        action="kb.bundle.exported",
        target=ctx.workspace_id,
        meta=meta,
        now=now,
        details={
            "collection": collection,
            "documents": len(out),
            "chunks": total_chunks,
            "expires_at": manifest.expires_at.isoformat(),
        },
    )
    return SignedBundle(
        manifest_json=manifest_json,
        signature=crypto.b64u(signature),
        key_id=key.key_id,
        public_key=crypto.b64u(key.public_key),
        manifest_sha256=crypto.sha256(body).hex(),
    )
