"""Asynchronous ingestion: claim, extract, chunk, index, embed (spec KH-02, KH-03, KH-05).

Job state lives on `kb_document_versions` (status, attempts, lease, next attempt). A worker claims
a job through the SECURITY DEFINER function `kb_claim_job`, which uses `FOR UPDATE SKIP LOCKED` and a
lease, so several workers can run and a crashed worker's job is reclaimed when the lease expires.

Stages and recovery:

1. extract + chunk + keyword index (one transaction) -> status `indexed`; search works now.
2. embeddings (separate stage, outside any DB transaction while the provider runs) -> `embed_state`.
   Provider failures never remove the keyword index; they are retried by later worker passes.
3. permanent errors (unsupported or corrupt file) fail at once; other errors retry with exponential
   backoff until `max_attempts`, then `failed`. An operator can retry from the API.

Incremental indexing: chunks of a new version whose text matches a chunk of the same document keep
their stored embedding, so only changed passages are embedded again.
"""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text as sql_text

from ghostrelay_api.identity.context import RequestMeta
from ghostrelay_api.identity.db import Tx, transaction
from ghostrelay_api.knowledge import store
from ghostrelay_api.knowledge.chunking import (
    CHUNKER_VERSION,
    Chunk,
    ChunkingError,
    ChunkOptions,
    chunk_id,
    chunk_text,
    content_hash,
)
from ghostrelay_api.knowledge.embeddings import EmbeddingError, to_pgvector
from ghostrelay_api.knowledge.extract import Extracted, ExtractionError, extract
from ghostrelay_api.logs import get_logger

if TYPE_CHECKING:
    from sqlalchemy import Engine

    from ghostrelay_api.config import Settings
    from ghostrelay_api.knowledge.embeddings import EmbeddingProvider

log = get_logger("ghostrelay_api.knowledge")
WORKER_META = RequestMeta(None, "kb-worker", None)
_ERR_CLEAN = re.compile(r"[^\w .:,;()/=\-]")


@dataclass
class RunReport:
    processed: int = 0
    indexed: int = 0
    failed: int = 0
    requeued: int = 0
    embedded_versions: int = 0


def _safe_error(exc: BaseException) -> str:
    """Short, input-free error text for storage and display."""
    return _ERR_CLEAN.sub("", f"{type(exc).__name__}: {exc}")[:300]


def claim(
    engine: Engine, settings: Settings, workspace_id: uuid.UUID | None = None
) -> tuple[uuid.UUID, uuid.UUID] | None:
    with transaction(engine) as tx:
        row = tx.one(
            "SELECT workspace_id, version_id FROM kb_claim_job(:lease, CAST(:w AS uuid))",
            {"lease": settings.kb_worker_lease_seconds, "w": workspace_id},
        )
    if row is None or row.workspace_id is None:
        return None
    return row.workspace_id, row.version_id


def _fail(
    tx: Tx,
    settings: Settings,
    ws: uuid.UUID,
    doc_id: uuid.UUID,
    vid: uuid.UUID,
    version: int,
    error: str,
    now: datetime,
    *,
    code: str,
) -> None:
    tx.run(
        "UPDATE kb_document_versions SET status = 'failed', last_error = :e, locked_until = NULL WHERE id = :v",
        {"e": error, "v": vid},
    )
    store.audit_event(
        tx,
        settings,
        None,
        workspace_id=ws,
        action="kb.version.failed",
        target=doc_id,
        meta=WORKER_META,
        now=now,
        details={"version": version, "code": code},
    )


def process_version(
    engine: Engine,
    settings: Settings,
    embedder: EmbeddingProvider,
    ws: uuid.UUID,
    vid: uuid.UUID,
    now: datetime,
    report: RunReport | None = None,
) -> str:
    """Process one claimed version. Returns `indexed`, `failed`, `requeued`, `superseded` or `gone`."""
    report = report or RunReport()
    report.processed += 1
    with transaction(engine) as tx:
        tx.enter_workspace(ws)
        row = tx.one(
            "SELECT v.document_id, v.version, v.filename, v.media_type, v.raw, v.attempts, v.max_attempts "
            "FROM kb_document_versions v WHERE v.id = :v",
            {"v": vid},
        )
    if row is None:
        return "gone"
    doc_id, version = row.document_id, int(row.version)
    try:
        extracted = extract(row.filename, row.media_type, bytes(row.raw))
        opts = ChunkOptions(
            settings.kb_chunk_target_chars,
            settings.kb_chunk_overlap_chars,
            settings.kb_max_chunks_per_version,
        )
        chunks = chunk_text(extracted.text, opts)
        outcome = _persist(
            engine, settings, embedder, ws, vid, doc_id, version, extracted, chunks, now
        )
    except (ExtractionError, ChunkingError) as exc:
        code = exc.code if isinstance(exc, ExtractionError) else "too_many_chunks"
        with transaction(engine) as tx:
            tx.enter_workspace(ws)
            _fail(tx, settings, ws, doc_id, vid, version, _safe_error(exc), now, code=code)
        report.failed += 1
        return "failed"
    except Exception as exc:  # transient: database, memory, anything unexpected
        log.exception("kb_process_failed", version_id=str(vid))
        with transaction(engine) as tx:
            tx.enter_workspace(ws)
            if int(row.attempts) >= int(row.max_attempts):
                _fail(
                    tx,
                    settings,
                    ws,
                    doc_id,
                    vid,
                    version,
                    _safe_error(exc),
                    now,
                    code="max_attempts",
                )
                report.failed += 1
                return "failed"
            tx.run(
                "UPDATE kb_document_versions SET status = 'queued', locked_until = NULL, last_error = :e, "
                "next_attempt_at = now() + make_interval(secs => :s) WHERE id = :v",
                {
                    "e": _safe_error(exc),
                    "v": vid,
                    "s": settings.kb_retry_backoff_seconds * 2 ** (int(row.attempts) - 1),
                },
            )
        report.requeued += 1
        return "requeued"
    if outcome == "indexed":
        report.indexed += 1
    return outcome


def _persist(
    engine: Engine,
    settings: Settings,
    embedder: EmbeddingProvider,
    ws: uuid.UUID,
    vid: uuid.UUID,
    doc_id: uuid.UUID,
    version: int,
    extracted: Extracted,
    chunks: list[Chunk],
    now: datetime,
) -> str:
    text_sha = hashlib.sha256(extracted.text.encode()).digest()
    with transaction(engine) as tx:
        tx.enter_workspace(ws)
        doc = tx.one(
            "SELECT current_version, status FROM kb_documents WHERE id = :d FOR UPDATE",
            {"d": doc_id},
        )
        if doc is None or doc.status != "active":
            return "gone"
        meta = {k: v for k, v in extracted.metadata.items() if k not in {"title"}}
        meta["chunker"] = CHUNKER_VERSION
        tx.run(
            "UPDATE kb_document_versions SET text = :t, text_sha256 = :h, extractor = :x, metadata = CAST(:m AS jsonb) "
            "WHERE id = :v",
            {
                "t": extracted.text,
                "h": text_sha,
                "x": extracted.extractor,
                "m": json.dumps(meta, default=str),
                "v": vid,
            },
        )
        tx.run("DELETE FROM kb_chunks WHERE version_id = :v", {"v": vid})  # idempotent re-run
        if int(doc.current_version) > version:
            tx.run(
                "UPDATE kb_document_versions SET status = 'indexed', embed_state = 'skipped', chunk_count = 0, "
                "superseded_at = now(), indexed_at = now(), locked_until = NULL, last_error = NULL WHERE id = :v",
                {"v": vid},
            )
            return "superseded"
        reuse = {
            bytes(r.content_sha256): r.emb
            for r in tx.all(
                "SELECT DISTINCT ON (content_sha256) content_sha256, embedding::text AS emb FROM kb_chunks "
                "WHERE document_id = :d AND embed_model = :m AND embedding IS NOT NULL",
                {"d": doc_id, "m": embedder.info.model_id},
            )
        }
        rows = []
        reused = 0
        for c in chunks:
            h = content_hash(c.text)
            emb = reuse.get(h)
            reused += emb is not None
            rows.append(
                {
                    "id": chunk_id(str(doc_id), str(vid), c.ordinal, c.text),
                    "w": ws,
                    "d": doc_id,
                    "v": vid,
                    "o": c.ordinal,
                    "h": c.heading[:300],
                    "s": c.start,
                    "e": c.end,
                    "t": c.text,
                    "ch": h,
                    "em": embedder.info.model_id if emb else None,
                    "emb": emb,
                }
            )
        if rows:
            tx.conn.execute(
                sql_text(
                    "INSERT INTO kb_chunks (id, workspace_id, document_id, version_id, ordinal, heading, start_char, "
                    "end_char, text, content_sha256, embed_model, embedding) VALUES (:id, :w, :d, :v, :o, :h, :s, :e, "
                    ":t, :ch, :em, CAST(:emb AS vector))"
                ),
                rows,
            )
        tx.run(
            "DELETE FROM kb_chunks WHERE document_id = :d AND version_id <> :v",
            {"d": doc_id, "v": vid},
        )
        tx.run(
            "UPDATE kb_document_versions SET superseded_at = now() WHERE document_id = :d AND version < :n "
            "AND superseded_at IS NULL",
            {"d": doc_id, "n": version},
        )
        tx.run(
            "UPDATE kb_documents SET current_version = :n, updated_at = now() WHERE id = :d",
            {"n": version, "d": doc_id},
        )
        embed_state = "done" if reused == len(rows) else "pending"
        tx.run(
            "UPDATE kb_document_versions SET status = 'indexed', chunk_count = :n, embed_state = :es, "
            "embed_model = :em, indexed_at = now(), locked_until = NULL, last_error = NULL WHERE id = :v",
            {
                "n": len(rows),
                "es": embed_state,
                "em": embedder.info.model_id if reused == len(rows) else None,
                "v": vid,
            },
        )
        store.audit_event(
            tx,
            settings,
            None,
            workspace_id=ws,
            action="kb.version.indexed",
            target=doc_id,
            meta=WORKER_META,
            now=now,
            details={"version": version, "chunks": len(rows), "embeddings_reused": reused},
        )
    return "indexed"


def embed_version(
    engine: Engine,
    settings: Settings,
    embedder: EmbeddingProvider,
    ws: uuid.UUID,
    vid: uuid.UUID,
    now: datetime,
) -> bool:
    """Embed chunks that lack an embedding for the current model. Returns True when complete."""
    model = embedder.info.model_id
    with transaction(engine) as tx:
        tx.enter_workspace(ws)
        pending = [
            (r.id, r.heading, r.text)
            for r in tx.all(
                "SELECT id, heading, text FROM kb_chunks WHERE version_id = :v AND "
                "(embedding IS NULL OR embed_model IS DISTINCT FROM :m) ORDER BY ordinal",
                {"v": vid, "m": model},
            )
        ]
    try:
        vectors = (
            embedder.embed([f"{h}\n{t}" if h else t for _, h, t in pending]) if pending else []
        )
        if any(len(v) != embedder.info.dim for v in vectors):
            msg = "provider returned vectors of the wrong dimension"
            raise EmbeddingError(msg)
    except EmbeddingError as exc:
        with transaction(engine) as tx:
            tx.enter_workspace(ws)
            tx.run(
                "UPDATE kb_document_versions SET embed_state = 'failed', last_error = :e WHERE id = :v",
                {"e": _safe_error(exc), "v": vid},
            )
        log.warning("kb_embed_failed", version_id=str(vid), error=str(exc)[:200])
        return False
    with transaction(engine) as tx:
        tx.enter_workspace(ws)
        if vectors:
            tx.conn.execute(
                sql_text(
                    "UPDATE kb_chunks SET embedding = CAST(:e AS vector), embed_model = :m WHERE id = :id"
                ),
                [
                    {"e": to_pgvector(v), "m": model, "id": cid}
                    for (cid, _, _), v in zip(pending, vectors, strict=True)
                ],
            )
        tx.run(
            "UPDATE kb_document_versions SET embed_state = 'done', embed_model = :m, last_error = NULL WHERE id = :v",
            {"m": model, "v": vid},
        )
    return True


def run_pending(
    engine: Engine,
    settings: Settings,
    embedder: EmbeddingProvider,
    now: datetime,
    *,
    limit: int = 20,
) -> RunReport:
    """One worker pass: ingest queued versions, then embed versions that still need it."""
    report = RunReport()
    for _ in range(limit):
        claimed = claim(engine, settings)
        if claimed is None:
            break
        process_version(engine, settings, embedder, claimed[0], claimed[1], now, report)
    with transaction(engine) as tx:
        todo = [
            (r.workspace_id, r.version_id)
            for r in tx.all(
                "SELECT workspace_id, version_id FROM kb_pending_embeddings(:n)", {"n": limit}
            )
        ]
    for ws, vid in todo:
        if embed_version(engine, settings, embedder, ws, vid, now):
            report.embedded_versions += 1
    return report


def run_for_workspace(
    engine: Engine,
    settings: Settings,
    embedder: EmbeddingProvider,
    ws: uuid.UUID,
    now: datetime,
    *,
    limit: int = 20,
) -> RunReport:
    """Like `run_pending`, restricted to one workspace (admin trigger and request-time kick)."""
    report = RunReport()
    for _ in range(limit):
        claimed = claim(engine, settings, ws)
        if claimed is None:
            break
        process_version(engine, settings, embedder, ws, claimed[1], now, report)
    with transaction(engine) as tx:
        tx.enter_workspace(ws)
        todo = [
            r.id
            for r in tx.all(
                "SELECT v.id FROM kb_document_versions v JOIN kb_documents d ON d.id = v.document_id "
                "AND d.current_version = v.version WHERE v.status = 'indexed' AND v.embed_state IN ('pending','failed') LIMIT :n",
                {"n": limit},
            )
        ]
    for vid in todo:
        if embed_version(engine, settings, embedder, ws, vid, now):
            report.embedded_versions += 1
    return report
