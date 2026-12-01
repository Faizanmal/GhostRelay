"""Knowledge Hub HTTP API (ADR 0028). All routes are workspace scoped and session authenticated."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Query, Request

from ghostrelay_api.config import Settings
from ghostrelay_api.identity import workspaces
from ghostrelay_api.identity.errors import forbidden, invalid
from ghostrelay_api.identity.routes import _meta, _settings, session_tx
from ghostrelay_api.knowledge import access as acl
from ghostrelay_api.knowledge import bundle, ingest, retrieve, store
from ghostrelay_api.knowledge.answer import ChatClient, answer_question, make_chat
from ghostrelay_api.knowledge.embeddings import EmbeddingProvider, make_embedder
from ghostrelay_api.knowledge.rerank import HeuristicReranker
from ghostrelay_api.knowledge.schemas import (
    AskRequest,
    AskResponse,
    BundleRequest,
    CollectionOut,
    DocumentCreate,
    DocumentList,
    DocumentOut,
    DocumentPatch,
    ProcessReport,
    ProviderStatus,
    SearchRequest,
    SearchResponse,
    SignedBundle,
    StatusOut,
    UploadResponse,
    VersionCreate,
    VersionOut,
    VersionText,
)
from ghostrelay_api.logs import get_logger

log = get_logger("ghostrelay_api.knowledge")
router = APIRouter(prefix="/v1/workspaces/{workspace_id}/knowledge", tags=["knowledge"])


def embedder_for(request: Request) -> EmbeddingProvider:
    state = request.app.state
    if getattr(state, "kb_embedder", None) is None:
        state.kb_embedder = make_embedder(_settings(request))
    embedder: EmbeddingProvider = state.kb_embedder
    return embedder


def chat_for(request: Request) -> ChatClient | None:
    state = request.app.state
    if not hasattr(state, "kb_chat"):
        state.kb_chat = make_chat(_settings(request))
    chat: ChatClient | None = state.kb_chat
    return chat


def _kick(app: Any, workspace_id: uuid.UUID) -> None:
    """Background ingestion for one workspace. Failures stay in job state; the worker retries."""
    settings: Settings = app.state.settings
    try:
        embedder = getattr(app.state, "kb_embedder", None) or make_embedder(settings)
        app.state.kb_embedder = embedder
        ingest.run_for_workspace(
            app.state.engine, settings, embedder, workspace_id, app.state.clock()
        )
    except Exception:
        log.exception("kb_background_run_failed")


def _after_write(request: Request, background: BackgroundTasks, workspace_id: uuid.UUID) -> None:
    if _settings(request).kb_auto_process:
        background.add_task(_kick, request.app, workspace_id)


# --------------------------------------------------------------------------- documents


@router.post(
    "/documents",
    response_model=UploadResponse,
    status_code=202,
    operation_id="uploadKnowledgeDocument",
)
def upload_document(
    workspace_id: uuid.UUID, body: DocumentCreate, request: Request, background: BackgroundTasks
) -> UploadResponse:
    settings = _settings(request)
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        doc, version, unchanged = store.create_document(
            tx, settings, ctx, access, body, meta=_meta(request), now=now
        )
    if not unchanged:
        _after_write(request, background, workspace_id)
    return UploadResponse(document=doc, version=version, unchanged=unchanged)


@router.get("/documents", response_model=DocumentList, operation_id="listKnowledgeDocuments")
def list_documents(
    workspace_id: uuid.UUID,
    request: Request,
    collection: str | None = Query(default=None, max_length=40),
    doc_type: str | None = Query(default=None, max_length=20),
    status: str | None = Query(default=None, pattern="^(queued|processing|indexed|failed)$"),
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=100_000),
) -> DocumentList:
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        acl.require_any_read(access)
        docs, total = store.list_documents(
            tx,
            access,
            collection=collection,
            doc_type=doc_type,
            status=status,
            q=q,
            limit=limit,
            offset=offset,
        )
    return DocumentList(documents=docs, total=total)


@router.get(
    "/documents/{document_id}", response_model=DocumentOut, operation_id="getKnowledgeDocument"
)
def get_document(workspace_id: uuid.UUID, document_id: uuid.UUID, request: Request) -> DocumentOut:
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return store.get_document(tx, acl.load_access(tx, ctx), document_id)


@router.patch(
    "/documents/{document_id}", response_model=DocumentOut, operation_id="updateKnowledgeDocument"
)
def patch_document(
    workspace_id: uuid.UUID, document_id: uuid.UUID, body: DocumentPatch, request: Request
) -> DocumentOut:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        return store.patch_document(
            tx, _settings(request), ctx, access, document_id, body, meta=_meta(request), now=now
        )


@router.delete("/documents/{document_id}", operation_id="deleteKnowledgeDocument")
def delete_document(
    workspace_id: uuid.UUID, document_id: uuid.UUID, request: Request
) -> dict[str, int]:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        return store.delete_document(
            tx, _settings(request), ctx, access, document_id, meta=_meta(request), now=now
        )


@router.post(
    "/documents/{document_id}/versions",
    response_model=UploadResponse,
    status_code=202,
    operation_id="addKnowledgeVersion",
)
def add_version(
    workspace_id: uuid.UUID,
    document_id: uuid.UUID,
    body: VersionCreate,
    request: Request,
    background: BackgroundTasks,
) -> UploadResponse:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        doc, version, unchanged = store.add_version(
            tx, _settings(request), ctx, access, document_id, body, meta=_meta(request), now=now
        )
    if not unchanged:
        _after_write(request, background, workspace_id)
    return UploadResponse(document=doc, version=version, unchanged=unchanged)


@router.get(
    "/documents/{document_id}/versions",
    response_model=list[VersionOut],
    operation_id="listKnowledgeVersions",
)
def list_versions(
    workspace_id: uuid.UUID, document_id: uuid.UUID, request: Request
) -> list[VersionOut]:
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return store.list_versions(tx, acl.load_access(tx, ctx), document_id)


@router.get(
    "/documents/{document_id}/versions/{version}/text",
    response_model=VersionText,
    operation_id="getKnowledgeVersionText",
)
def get_version_text(
    workspace_id: uuid.UUID, document_id: uuid.UUID, version: int, request: Request
) -> VersionText:
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        text, meta = store.version_text(tx, acl.load_access(tx, ctx), document_id, version)
    return VersionText(document_id=document_id, version=version, text=text, metadata=meta)


@router.post(
    "/documents/{document_id}/versions/{version}/retry",
    response_model=VersionOut,
    status_code=202,
    operation_id="retryKnowledgeVersion",
)
def retry_version(
    workspace_id: uuid.UUID,
    document_id: uuid.UUID,
    version: int,
    request: Request,
    background: BackgroundTasks,
) -> VersionOut:
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        out = store.retry_version(
            tx,
            _settings(request),
            ctx,
            acl.load_access(tx, ctx),
            document_id,
            version,
            meta=_meta(request),
            now=now,
        )
    _after_write(request, background, workspace_id)
    return out


# --------------------------------------------------------------------------- source records


@router.post(
    "/sources",
    response_model=UploadResponse,
    status_code=202,
    operation_id="upsertKnowledgeSource",
)
def upsert_source(
    workspace_id: uuid.UUID, body: DocumentCreate, request: Request, background: BackgroundTasks
) -> UploadResponse:
    """Index a record from another module (incident, inspection). Same `source_ref` = new version."""
    if body.source_ref is None:
        raise invalid("source_ref is required")
    return upload_document(workspace_id, body, request, background)


@router.delete("/sources", operation_id="deleteKnowledgeSource")
def delete_source(
    workspace_id: uuid.UUID, request: Request, source_ref: str = Query(min_length=1, max_length=200)
) -> dict[str, int]:
    """Remove the index entries when the source record is removed."""
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        return store.delete_by_source_ref(
            tx,
            _settings(request),
            ctx,
            acl.load_access(tx, ctx),
            source_ref,
            meta=_meta(request),
            now=now,
        )


# --------------------------------------------------------------------------- retrieval


@router.post("/search", response_model=SearchResponse, operation_id="searchKnowledge")
def search(workspace_id: uuid.UUID, body: SearchRequest, request: Request) -> SearchResponse:
    embedder = embedder_for(request)
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        acl.require_any_read(access)
        return retrieve.search(tx, access, embedder, body, reranker=HeuristicReranker())


@router.post("/ask", response_model=AskResponse, operation_id="askKnowledge")
def ask(workspace_id: uuid.UUID, body: AskRequest, request: Request) -> AskResponse:
    embedder = embedder_for(request)
    chat = chat_for(request)
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        acl.require_any_read(access)
        found = retrieve.search(
            tx,
            access,
            embedder,
            SearchRequest(query=body.question, limit=body.limit, filters=body.filters),
            reranker=HeuristicReranker(),
        )
    return answer_question(
        body.question,
        found.hits,
        retrieval_mode=found.mode,
        chat=chat,
        degraded_reason=found.degraded_reason,
    )


# --------------------------------------------------------------------------- admin and status


@router.get("/status", response_model=StatusOut, operation_id="getKnowledgeStatus")
def status(workspace_id: uuid.UUID, request: Request) -> StatusOut:
    embedder = embedder_for(request)
    settings = _settings(request)
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        acl.require_any_read(acl.load_access(tx, ctx))
        by_status = {
            r.status: int(r.n)
            for r in tx.all(
                "SELECT v.status, count(*) AS n FROM kb_document_versions v JOIN kb_documents d "
                "ON d.id = v.document_id AND d.latest_version = v.version WHERE d.status = 'active' GROUP BY v.status"
            )
        }
        counts = tx.one(
            "SELECT (SELECT count(*) FROM kb_documents WHERE status = 'active') AS docs, "
            "(SELECT count(*) FROM kb_chunks) AS chunks, "
            "(SELECT count(*) FROM kb_chunks WHERE embedding IS NOT NULL AND embed_model = :m) AS embedded, "
            "(SELECT count(*) FROM kb_document_versions v JOIN kb_documents d ON d.id = v.document_id "
            " AND d.current_version = v.version WHERE v.status = 'indexed' AND v.embed_state IN ('pending','failed')) AS pending, "
            "EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS vec",
            {"m": embedder.info.model_id},
        )
    assert counts is not None  # noqa: S101 - aggregate query always returns a row
    return StatusOut(
        documents=int(counts.docs),
        versions_by_status=by_status,
        chunks=int(counts.chunks),
        chunks_embedded=int(counts.embedded),
        embed_pending_versions=int(counts.pending),
        embedding=ProviderStatus(
            provider=embedder.info.provider,
            model_id=embedder.info.model_id,
            dim=embedder.info.dim,
            locality=embedder.info.locality,
            semantic=embedder.info.semantic,
        ),
        vector_search="available" if counts.vec else "unavailable",
        reranker=HeuristicReranker.reranker_id,
        answer_mode="generative"
        if settings.kb_answer_provider == "openai_compatible"
        else "extractive",
    )


@router.get(
    "/collections", response_model=list[CollectionOut], operation_id="listKnowledgeCollections"
)
def list_collections(workspace_id: uuid.UUID, request: Request) -> list[CollectionOut]:
    with session_tx(request) as (tx, principal, _):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        acl.require_any_read(access)
        cond, params = access.sql("d")
        rows = tx.all(
            "SELECT d.collection AS name, count(*) AS documents, max(d.updated_at) AS updated_at, "  # noqa: S608 - cond is a fixed fragment
            "coalesce(sum((SELECT count(*) FROM kb_chunks c WHERE c.document_id = d.id)), 0) AS chunks "
            f"FROM kb_documents d WHERE {cond} GROUP BY d.collection ORDER BY d.collection",
            params,
        )
    return [
        CollectionOut(
            name=r.name, documents=int(r.documents), chunks=int(r.chunks), updated_at=r.updated_at
        )
        for r in rows
    ]


@router.post(
    "/collections/{collection}/bundle",
    response_model=SignedBundle,
    operation_id="downloadKnowledgeBundle",
)
def download_bundle(
    workspace_id: uuid.UUID, collection: str, body: BundleRequest, request: Request
) -> SignedBundle:
    embedder = embedder_for(request)
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        access = acl.load_access(tx, ctx)
        acl.require_any_read(access)
        if not any(g.permission == "kb:download" for g in ctx.grants):
            raise forbidden("requires kb:download")
        return bundle.build_bundle(
            tx,
            _settings(request),
            ctx,
            access,
            embedder.info,
            collection,
            include_embeddings=body.include_embeddings,
            meta=_meta(request),
            now=now,
        )


@router.post("/process", response_model=ProcessReport, operation_id="processKnowledgeQueue")
def process_queue(workspace_id: uuid.UUID, request: Request) -> ProcessReport:
    """Run pending ingestion and embedding for this workspace now (operators; the worker does it too)."""
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("kb:manage")
    report = ingest.run_for_workspace(
        request.app.state.engine, _settings(request), embedder_for(request), workspace_id, now
    )
    return ProcessReport(**report.__dict__)


@router.post(
    "/reindex", response_model=dict[str, int], status_code=202, operation_id="reindexKnowledge"
)
def reindex(
    workspace_id: uuid.UUID, request: Request, background: BackgroundTasks
) -> dict[str, int]:
    """Re-embed current versions whose chunks were embedded with a different model."""
    embedder = embedder_for(request)
    with session_tx(request) as (tx, principal, now):
        ctx = workspaces.load_context(tx, principal.user_id, workspace_id)
        ctx.require("kb:manage")
        n = tx.run(
            "UPDATE kb_document_versions v SET embed_state = 'pending' FROM kb_documents d "
            "WHERE d.id = v.document_id AND d.current_version = v.version AND v.status = 'indexed' "
            "AND v.embed_model IS DISTINCT FROM :m",
            {"m": embedder.info.model_id},
        )
        store.audit_event(
            tx,
            _settings(request),
            ctx,
            workspace_id=workspace_id,
            action="kb.index.reindex_requested",
            target=workspace_id,
            meta=_meta(request),
            now=now,
            details={"model": embedder.info.model_id, "versions": n},
        )
    _after_write(request, background, workspace_id)
    return {"versions_queued": n}
