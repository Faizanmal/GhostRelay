"""Persistence and lifecycle of documents and versions (spec KH-02).

All functions run inside a tenant transaction (`Tx`), so RLS isolates workspaces, and take an
`Access` so unreadable documents are indistinguishable from missing ones.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import uuid
from datetime import datetime
from typing import TYPE_CHECKING, Any

from ghostrelay_api.identity import audit
from ghostrelay_api.identity.errors import ApiError, conflict, invalid, not_found
from ghostrelay_api.knowledge import access as acl
from ghostrelay_api.knowledge.schemas import (
    DocumentCreate,
    DocumentOut,
    DocumentPatch,
    VersionCreate,
    VersionOut,
)

if TYPE_CHECKING:
    from ghostrelay_api.config import Settings
    from ghostrelay_api.identity.context import RequestMeta
    from ghostrelay_api.identity.db import Tx
    from ghostrelay_api.identity.rbac import WorkspaceContext
    from ghostrelay_api.knowledge.access import Access


def too_many(detail: str) -> ApiError:
    return ApiError(429, "PolicyDenied", "Too Many Requests", detail)


def decode_content(content_base64: str | None, content_text: str | None, max_bytes: int) -> bytes:
    if content_text is not None:
        raw = content_text.encode("utf-8")
    else:
        assert content_base64 is not None  # noqa: S101 - schema guarantees one of the two
        try:
            raw = base64.b64decode(content_base64, validate=True)
        except binascii.Error, ValueError:
            raise invalid("content_base64 is not valid base64") from None
    if not raw:
        raise invalid("document is empty")
    if len(raw) > max_bytes:
        raise ApiError(
            413, "ValidationError", "Payload Too Large", f"document exceeds {max_bytes} bytes"
        )
    return raw


def _audit(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext | None,
    *,
    workspace_id: uuid.UUID,
    action: str,
    target: str | uuid.UUID,
    meta: RequestMeta,
    now: datetime,
    details: dict[str, Any],
) -> None:
    signer = None
    if settings.key_encryption_key is not None:
        from ghostrelay_api.identity import workspaces

        signer = workspaces.signer(tx, settings, workspace_id)
    audit.record(
        tx,
        action=action,
        meta=meta,
        now=now,
        workspace_id=workspace_id,
        actor_user_id=None if ctx is None else ctx.user_id,
        target_type="kb_document",
        target_id=target,
        details=details,
        signer=signer,
    )


audit_event = _audit

_VERSION_COLS = (
    "v.id, v.version, v.filename, v.media_type, v.size_bytes, v.content_sha256, v.status, v.embed_state, "
    "v.embed_model, v.chunk_count, v.attempts, v.max_attempts, v.last_error, v.extractor, v.note, "
    "(d.current_version = v.version) AS is_current, v.created_at, v.indexed_at, v.superseded_at"
)


def _version_out(row: Any) -> VersionOut:
    data = dict(row._mapping)
    data["content_sha256"] = bytes(data["content_sha256"]).hex()
    return VersionOut.model_validate(data)


def _document_out(row: Any, latest: Any | None) -> DocumentOut:
    data = {k: v for k, v in row._mapping.items() if k in DocumentOut.model_fields}
    data["tags"] = list(data["tags"])
    return DocumentOut.model_validate(
        {**data, "latest": None if latest is None else _version_out(latest)}
    )


_DOC_COLS = (
    "d.id, d.title, d.doc_type, d.collection, d.classification, d.resource_id, d.tags, d.source_ref, "
    "d.current_version, d.latest_version, d.created_at, d.updated_at"
)


def _latest_version(tx: Tx, doc_id: uuid.UUID) -> Any | None:
    return tx.one(
        f"SELECT {_VERSION_COLS} FROM kb_document_versions v JOIN kb_documents d ON d.id = v.document_id "  # noqa: S608
        "WHERE v.document_id = :d ORDER BY v.version DESC LIMIT 1",
        {"d": doc_id},
    )


def get_document_row(tx: Tx, access: Access, doc_id: uuid.UUID, *, lock: bool = False) -> Any:
    cond, params = access.sql("d")
    row = tx.one(
        f"SELECT {_DOC_COLS}, d.status FROM kb_documents d WHERE d.id = :id AND {cond}"  # noqa: S608
        + (" FOR UPDATE" if lock else ""),
        {"id": doc_id, **params},
    )
    if row is None:
        raise not_found("document")
    return row


def get_document(tx: Tx, access: Access, doc_id: uuid.UUID) -> DocumentOut:
    row = get_document_row(tx, access, doc_id)
    return _document_out(row, _latest_version(tx, doc_id))


def list_documents(
    tx: Tx,
    access: Access,
    *,
    collection: str | None,
    doc_type: str | None,
    status: str | None,
    q: str | None,
    limit: int,
    offset: int,
) -> tuple[list[DocumentOut], int]:
    cond, params = access.sql("d")
    where = [cond]
    if collection:
        where.append("d.collection = :collection")
        params["collection"] = collection
    if doc_type:
        where.append("d.doc_type = :doc_type")
        params["doc_type"] = doc_type
    if q:
        where.append("(d.title ILIKE :q OR d.source_ref ILIKE :q)")
        params["q"] = "%" + q.replace("%", r"\%").replace("_", r"\_")[:100] + "%"
    if status:
        where.append(
            "EXISTS (SELECT 1 FROM kb_document_versions v WHERE v.document_id = d.id "
            "AND v.version = d.latest_version AND v.status = :status)"
        )
        params["status"] = status
    clause = " AND ".join(where)
    total = int(tx.scalar(f"SELECT count(*) FROM kb_documents d WHERE {clause}", params) or 0)  # noqa: S608
    rows = tx.all(
        f"SELECT {_DOC_COLS} FROM kb_documents d WHERE {clause} "  # noqa: S608
        "ORDER BY d.updated_at DESC, d.id LIMIT :limit OFFSET :offset",
        {**params, "limit": limit, "offset": offset},
    )
    return [_document_out(r, _latest_version(tx, r.id)) for r in rows], total


def list_versions(tx: Tx, access: Access, doc_id: uuid.UUID) -> list[VersionOut]:
    get_document_row(tx, access, doc_id)
    rows = tx.all(
        f"SELECT {_VERSION_COLS} FROM kb_document_versions v JOIN kb_documents d ON d.id = v.document_id "  # noqa: S608
        "WHERE v.document_id = :d ORDER BY v.version DESC",
        {"d": doc_id},
    )
    return [_version_out(r) for r in rows]


def version_text(
    tx: Tx, access: Access, doc_id: uuid.UUID, version: int
) -> tuple[str, dict[str, Any]]:
    get_document_row(tx, access, doc_id)
    row = tx.one(
        "SELECT text, metadata, status FROM kb_document_versions WHERE document_id = :d AND version = :v",
        {"d": doc_id, "v": version},
    )
    if row is None or row.text is None:
        raise not_found("document version")
    return str(row.text), dict(row.metadata)


def _check_rate(tx: Tx, settings: Settings, workspace_id: uuid.UUID) -> None:
    recent = tx.scalar(
        "SELECT count(*) FROM kb_document_versions WHERE workspace_id = :w "
        "AND created_at > now() - interval '1 minute'",
        {"w": workspace_id},
    )
    if int(recent or 0) >= settings.kb_max_uploads_per_minute:
        raise too_many(
            f"ingestion rate limit: {settings.kb_max_uploads_per_minute} uploads per minute"
        )


def _insert_version(
    tx: Tx,
    settings: Settings,
    *,
    workspace_id: uuid.UUID,
    doc_id: uuid.UUID,
    filename: str,
    media_type: str,
    raw: bytes,
    note: str,
    user_id: uuid.UUID | None,
) -> tuple[uuid.UUID, int]:
    version = int(
        tx.scalar(
            "UPDATE kb_documents SET latest_version = latest_version + 1, updated_at = now() "
            "WHERE id = :d RETURNING latest_version",
            {"d": doc_id},
        )
    )
    vid = uuid.uuid4()
    tx.run(
        "INSERT INTO kb_document_versions (id, workspace_id, document_id, version, filename, media_type, "
        "size_bytes, content_sha256, raw, note, created_by, max_attempts) "
        "VALUES (:id, :w, :d, :v, :fn, :mt, :sz, :sha, :raw, :note, :u, :ma)",
        {
            "id": vid,
            "w": workspace_id,
            "d": doc_id,
            "v": version,
            "fn": filename,
            "mt": media_type[:100],
            "sz": len(raw),
            "sha": hashlib.sha256(raw).digest(),
            "raw": raw,
            "note": note,
            "u": user_id,
            "ma": 4,
        },
    )
    return vid, version


def _latest_same(tx: Tx, doc_id: uuid.UUID, raw: bytes) -> Any | None:
    return tx.one(
        f"SELECT {_VERSION_COLS} FROM kb_document_versions v JOIN kb_documents d ON d.id = v.document_id "  # noqa: S608
        "WHERE v.document_id = :d AND v.version = d.latest_version AND v.content_sha256 = :sha "
        "AND v.status <> 'failed'",
        {"d": doc_id, "sha": hashlib.sha256(raw).digest()},
    )


def create_document(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    body: DocumentCreate,
    *,
    meta: RequestMeta,
    now: datetime,
) -> tuple[DocumentOut, VersionOut, bool]:
    acl.require_write(ctx, access, body.classification, body.resource_id)
    raw = decode_content(body.content_base64, body.content_text, settings.kb_max_upload_bytes)
    if (
        body.resource_id is not None
        and tx.scalar("SELECT 1 FROM resources WHERE id = :r", {"r": body.resource_id}) is None
    ):
        raise invalid("resource_id does not exist in this workspace")
    if body.source_ref is not None:
        existing = tx.scalar(
            "SELECT id FROM kb_documents WHERE source_ref = :s AND status = 'active'",
            {"s": body.source_ref},
        )
        if existing is not None:
            return upsert_version(
                tx, settings, ctx, access, existing, body, raw, meta=meta, now=now
            )
    _check_rate(tx, settings, ctx.workspace_id)
    doc_id = uuid.uuid4()
    tx.run(
        "INSERT INTO kb_documents (id, workspace_id, title, doc_type, collection, classification, "
        "resource_id, tags, source_ref, created_by) VALUES (:id, :w, :t, :dt, :c, :cl, :r, :tags, :s, :u)",
        {
            "id": doc_id,
            "w": ctx.workspace_id,
            "t": body.title.strip(),
            "dt": body.doc_type,
            "c": body.collection,
            "cl": body.classification,
            "r": body.resource_id,
            "tags": list(dict.fromkeys(body.tags)),
            "s": body.source_ref,
            "u": ctx.user_id,
        },
    )
    vid, version = _insert_version(
        tx,
        settings,
        workspace_id=ctx.workspace_id,
        doc_id=doc_id,
        filename=body.filename,
        media_type=body.media_type,
        raw=raw,
        note=body.note,
        user_id=ctx.user_id,
    )
    _audit(
        tx,
        settings,
        ctx,
        workspace_id=ctx.workspace_id,
        action="kb.document.created",
        target=doc_id,
        meta=meta,
        now=now,
        details={
            "title": body.title.strip()[:120],
            "doc_type": body.doc_type,
            "classification": body.classification,
            "collection": body.collection,
            "version": version,
            "sha256": hashlib.sha256(raw).hexdigest(),
        },
    )
    return get_document(tx, access, doc_id), _one_version(tx, vid), False


def _one_version(tx: Tx, vid: uuid.UUID) -> VersionOut:
    row = tx.one(
        f"SELECT {_VERSION_COLS} FROM kb_document_versions v JOIN kb_documents d ON d.id = v.document_id "  # noqa: S608
        "WHERE v.id = :v",
        {"v": vid},
    )
    assert row is not None  # noqa: S101 - just inserted in this transaction
    return _version_out(row)


def upsert_version(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    doc_id: uuid.UUID,
    body: DocumentCreate | VersionCreate,
    raw: bytes,
    *,
    meta: RequestMeta,
    now: datetime,
) -> tuple[DocumentOut, VersionOut, bool]:
    doc = get_document_row(tx, access, doc_id, lock=True)
    acl.require_write(ctx, access, doc.classification, doc.resource_id)
    same = _latest_same(tx, doc_id, raw)
    if same is not None:
        return get_document(tx, access, doc_id), _version_out(same), True
    _check_rate(tx, settings, ctx.workspace_id)
    if isinstance(body, DocumentCreate):
        tx.run(
            "UPDATE kb_documents SET title = :t WHERE id = :d",
            {"t": body.title.strip(), "d": doc_id},
        )
    vid, version = _insert_version(
        tx,
        settings,
        workspace_id=ctx.workspace_id,
        doc_id=doc_id,
        filename=body.filename,
        media_type=body.media_type,
        raw=raw,
        note=body.note,
        user_id=ctx.user_id,
    )
    _audit(
        tx,
        settings,
        ctx,
        workspace_id=ctx.workspace_id,
        action="kb.version.created",
        target=doc_id,
        meta=meta,
        now=now,
        details={"version": version, "sha256": hashlib.sha256(raw).hexdigest()},
    )
    return get_document(tx, access, doc_id), _one_version(tx, vid), False


def add_version(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    doc_id: uuid.UUID,
    body: VersionCreate,
    *,
    meta: RequestMeta,
    now: datetime,
) -> tuple[DocumentOut, VersionOut, bool]:
    raw = decode_content(body.content_base64, body.content_text, settings.kb_max_upload_bytes)
    return upsert_version(tx, settings, ctx, access, doc_id, body, raw, meta=meta, now=now)


def patch_document(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    doc_id: uuid.UUID,
    body: DocumentPatch,
    *,
    meta: RequestMeta,
    now: datetime,
) -> DocumentOut:
    doc = get_document_row(tx, access, doc_id, lock=True)
    acl.require_write(ctx, access, doc.classification, doc.resource_id)
    changes: dict[str, Any] = {}
    for key in ("title", "doc_type", "collection", "classification", "tags"):
        value = getattr(body, key)
        if value is not None:
            changes[key] = value.strip() if isinstance(value, str) else value
    if "resource_id" in body.model_fields_set:
        changes["resource_id"] = body.resource_id
    if not changes:
        return get_document(tx, access, doc_id)
    new_class = changes.get("classification", doc.classification)
    new_res = changes.get("resource_id", doc.resource_id)
    acl.require_write(ctx, access, new_class, new_res)  # cannot move a document out of reach
    if (
        new_res is not None
        and tx.scalar("SELECT 1 FROM resources WHERE id = :r", {"r": new_res}) is None
    ):
        raise invalid("resource_id does not exist in this workspace")
    sets = ", ".join(f"{k} = :{k}" for k in changes)
    tx.run(
        f"UPDATE kb_documents SET {sets}, updated_at = now() WHERE id = :d",  # noqa: S608 - fixed column names
        {**changes, "d": doc_id},
    )
    _audit(
        tx,
        settings,
        ctx,
        workspace_id=ctx.workspace_id,
        action="kb.document.updated",
        target=doc_id,
        meta=meta,
        now=now,
        details={k: (str(v) if v is not None else None) for k, v in changes.items() if k != "tags"},
    )
    return get_document(tx, access, doc_id)


def delete_document(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    doc_id: uuid.UUID,
    *,
    meta: RequestMeta,
    now: datetime,
) -> dict[str, int]:
    """Purge text, raw bytes, chunks and embeddings. Only a tombstone row remains (spec R7)."""
    doc = get_document_row(tx, access, doc_id, lock=True)
    ctx.require("kb:manage")
    chunks = tx.run("DELETE FROM kb_chunks WHERE document_id = :d", {"d": doc_id})
    versions = tx.run("DELETE FROM kb_document_versions WHERE document_id = :d", {"d": doc_id})
    tx.run(
        "UPDATE kb_documents SET status = 'deleted', deleted_at = now(), current_version = 0, "
        "title = '[deleted]', tags = '{}', source_ref = NULL, updated_at = now() WHERE id = :d",
        {"d": doc_id},
    )
    _audit(
        tx,
        settings,
        ctx,
        workspace_id=ctx.workspace_id,
        action="kb.document.deleted",
        target=doc_id,
        meta=meta,
        now=now,
        details={
            "chunks_removed": chunks,
            "versions_removed": versions,
            "classification": doc.classification,
        },
    )
    return {"chunks_removed": chunks, "versions_removed": versions}


def delete_by_source_ref(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    source_ref: str,
    *,
    meta: RequestMeta,
    now: datetime,
) -> dict[str, int]:
    doc_id = tx.scalar(
        "SELECT id FROM kb_documents WHERE source_ref = :s AND status = 'active'", {"s": source_ref}
    )
    if doc_id is None:
        raise not_found("source")
    return delete_document(tx, settings, ctx, access, doc_id, meta=meta, now=now)


def retry_version(
    tx: Tx,
    settings: Settings,
    ctx: WorkspaceContext,
    access: Access,
    doc_id: uuid.UUID,
    version: int,
    *,
    meta: RequestMeta,
    now: datetime,
) -> VersionOut:
    doc = get_document_row(tx, access, doc_id, lock=True)
    acl.require_write(ctx, access, doc.classification, doc.resource_id)
    row = tx.one(
        "SELECT id, status, embed_state FROM kb_document_versions WHERE document_id = :d AND version = :v",
        {"d": doc_id, "v": version},
    )
    if row is None:
        raise not_found("document version")
    if row.status == "failed":
        tx.run(
            "UPDATE kb_document_versions SET status = 'queued', attempts = 0, last_error = NULL, "
            "next_attempt_at = now(), locked_until = NULL WHERE id = :v",
            {"v": row.id},
        )
    elif row.status == "indexed" and row.embed_state == "failed":
        tx.run(
            "UPDATE kb_document_versions SET embed_state = 'pending' WHERE id = :v", {"v": row.id}
        )
    else:
        raise conflict(f"version is {row.status}; nothing to retry")
    _audit(
        tx,
        settings,
        ctx,
        workspace_id=ctx.workspace_id,
        action="kb.version.retried",
        target=doc_id,
        meta=meta,
        now=now,
        details={"version": version},
    )
    return _one_version(tx, row.id)
