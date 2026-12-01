"""Request and response models for the Knowledge Hub API (ADR 0028)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints, model_validator

from ghostrelay_api.identity.schemas import Strict

DocType = Literal[
    "manual", "policy", "sop", "maintenance", "inspection", "incident", "report", "other"
]
Classification = Literal["general", "restricted"]
Collection = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9_-]{0,39}$")]
Tag = Annotated[str, StringConstraints(min_length=1, max_length=40)]
SearchMode = Literal["hybrid", "keyword", "vector"]

MAX_BASE64 = 36_000_000


class DocumentCreate(Strict):
    title: str = Field(min_length=1, max_length=300)
    doc_type: DocType = "other"
    collection: Collection = "general"
    classification: Classification = "general"
    resource_id: uuid.UUID | None = None
    tags: list[Tag] = Field(default_factory=list, max_length=20)
    source_ref: str | None = Field(default=None, min_length=1, max_length=200)
    filename: str = Field(min_length=1, max_length=255, pattern=r"^[^/\\\x00-\x1f]+$")
    media_type: str = Field(default="text/plain", max_length=100)
    content_base64: str | None = Field(default=None, max_length=MAX_BASE64)
    content_text: str | None = Field(default=None, max_length=5_000_000)
    note: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def _one_content(self) -> DocumentCreate:
        if (self.content_base64 is None) == (self.content_text is None):
            msg = "provide exactly one of content_base64 or content_text"
            raise ValueError(msg)
        return self


class VersionCreate(Strict):
    filename: str = Field(min_length=1, max_length=255, pattern=r"^[^/\\\x00-\x1f]+$")
    media_type: str = Field(default="text/plain", max_length=100)
    content_base64: str | None = Field(default=None, max_length=MAX_BASE64)
    content_text: str | None = Field(default=None, max_length=5_000_000)
    note: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def _one_content(self) -> VersionCreate:
        if (self.content_base64 is None) == (self.content_text is None):
            msg = "provide exactly one of content_base64 or content_text"
            raise ValueError(msg)
        return self


class DocumentPatch(Strict):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    doc_type: DocType | None = None
    collection: Collection | None = None
    classification: Classification | None = None
    resource_id: uuid.UUID | None = None  # null clears; omit to keep
    tags: list[Tag] | None = Field(default=None, max_length=20)


class SearchFilters(Strict):
    collections: list[Collection] = Field(default_factory=list, max_length=20)
    doc_types: list[DocType] = Field(default_factory=list, max_length=8)
    tags: list[Tag] = Field(default_factory=list, max_length=20)
    resource_ids: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    document_ids: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    source_refs: list[str] = Field(default_factory=list, max_length=50)
    updated_after: datetime | None = None


class SearchRequest(Strict):
    query: str = Field(min_length=1, max_length=500)
    limit: int = Field(default=8, ge=1, le=25)
    mode: SearchMode = "hybrid"
    rerank: bool = True
    filters: SearchFilters = Field(default_factory=SearchFilters)


class AskRequest(Strict):
    question: str = Field(min_length=1, max_length=500)
    limit: int = Field(default=6, ge=1, le=12)
    filters: SearchFilters = Field(default_factory=SearchFilters)


class BundleRequest(Strict):
    include_embeddings: bool = True


class VersionOut(BaseModel):
    id: uuid.UUID
    version: int
    filename: str
    media_type: str
    size_bytes: int
    content_sha256: str
    status: Literal["queued", "processing", "indexed", "failed"]
    embed_state: Literal["pending", "done", "failed", "skipped"]
    embed_model: str | None
    chunk_count: int
    attempts: int
    max_attempts: int
    last_error: str | None
    extractor: str | None
    note: str
    is_current: bool
    created_at: datetime
    indexed_at: datetime | None
    superseded_at: datetime | None


class DocumentOut(BaseModel):
    id: uuid.UUID
    title: str
    doc_type: DocType
    collection: str
    classification: Classification
    resource_id: uuid.UUID | None
    tags: list[str]
    source_ref: str | None
    current_version: int
    latest_version: int
    created_at: datetime
    updated_at: datetime
    latest: VersionOut | None = None


class DocumentList(BaseModel):
    documents: list[DocumentOut]
    total: int


class UploadResponse(BaseModel):
    document: DocumentOut
    version: VersionOut
    unchanged: bool = False


class VersionText(BaseModel):
    document_id: uuid.UUID
    version: int
    text: str
    metadata: dict[str, object]


class Citation(BaseModel):
    n: int
    chunk_id: str
    document_id: uuid.UUID
    document_title: str
    version: int
    heading: str
    start_char: int
    end_char: int
    quote: str
    flags: list[str] = Field(default_factory=list)


class HitOut(BaseModel):
    chunk_id: str
    document_id: uuid.UUID
    document_title: str
    doc_type: str
    collection: str
    classification: str
    version: int
    heading: str
    start_char: int
    end_char: int
    text: str
    keyword_rank: int | None
    vector_rank: int | None
    vector_similarity: float | None
    fused_score: float
    rerank_score: float | None
    coverage: float | None = None
    flags: list[str] = Field(default_factory=list)


class SearchResponse(BaseModel):
    mode: Literal["hybrid", "keyword", "vector"]
    requested_mode: SearchMode
    reranked: bool
    reranker: str | None
    embedding_model: str | None
    degraded_reason: str | None
    hits: list[HitOut]


class AnswerSentence(BaseModel):
    text: str
    citations: list[int]
    support: float


class AskResponse(BaseModel):
    status: Literal["answered", "insufficient_context"]
    answer: str
    sentences: list[AnswerSentence]
    citations: list[Citation]
    mode: Literal["extractive", "generative"]
    retrieval_mode: str
    coverage: float
    dropped_ungrounded: int
    excluded_flagged: int
    degraded_reason: str | None = None
    simulated: bool = False


class ProviderStatus(BaseModel):
    provider: str
    model_id: str
    dim: int
    locality: str
    semantic: bool


class StatusOut(BaseModel):
    documents: int
    versions_by_status: dict[str, int]
    chunks: int
    chunks_embedded: int
    embed_pending_versions: int
    embedding: ProviderStatus
    vector_search: Literal["available", "unavailable"]
    vector_label: Literal["EXPERIMENTAL"] = "EXPERIMENTAL"
    reranker: str
    answer_mode: Literal["extractive", "generative"]


class ProcessReport(BaseModel):
    processed: int
    indexed: int
    failed: int
    requeued: int
    embedded_versions: int


class CollectionOut(BaseModel):
    name: str
    documents: int
    chunks: int
    updated_at: datetime | None


class BundleChunk(BaseModel):
    id: str
    ordinal: int
    heading: str
    start_char: int
    end_char: int
    text: str
    embedding_q: list[int] | None = None  # int8-quantised unit vector (signed data has no floats)


class BundleDocument(BaseModel):
    id: uuid.UUID
    title: str
    doc_type: str
    classification: str
    version: int
    content_sha256: str
    tags: list[str]
    updated_at: datetime
    chunks: list[BundleChunk]


class BundleManifest(BaseModel):
    format: Literal["ghostrelay.kb.bundle/1"] = "ghostrelay.kb.bundle/1"
    workspace_id: uuid.UUID
    collection: str
    generated_at: datetime
    expires_at: datetime
    generated_for: uuid.UUID
    embedding_model: str | None
    embedding_dim: int | None
    embedding_scale: int = 127
    chunker: str
    documents: list[BundleDocument]


class SignedBundle(BaseModel):
    manifest_json: str  # canonical JSON string; the signature covers its UTF-8 bytes
    signature: str  # base64url Ed25519
    key_id: uuid.UUID
    public_key: str  # base64url, for offline verification against the pinned workspace key
    manifest_sha256: str
