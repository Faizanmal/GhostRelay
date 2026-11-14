# Requirements: Knowledge Hub (organizational RAG)

## Introduction
Local ingestion, indexing and retrieval over runbooks, documents, incident history and attachments, with citations. Index is a derived projection. Architecture: ADR 0002, 0009, `docs/architecture/05` §4, `09` §6.

## Requirements

### R1 Sources
1. THE system SHALL ingest Automerge articles, uploaded text/Markdown/PDF (PDF text extraction library selected at implementation after validation), and incident notes, recording `kb.source.added` with the source reference and hash.
2. Source content SHALL remain authoritative in docs/blobs. The index SHALL be rebuildable (INV-3).

### R2 Indexing
1. THE system SHALL chunk text deterministically, index chunks in FTS5, and, when an embedding model is available, store embeddings per `(chunk, model digest)`.
2. IF the embedding model changes, THEN THE system SHALL re-embed in the background and SHALL continue serving FTS results.
3. Index tables SHALL not be synced between nodes.

### R3 Retrieval
1. THE query SHALL support hybrid retrieval (FTS + vector when available) with reciprocal rank fusion and SHALL report the mode (`hybrid` or `fts-only`).
2. Every answer built from retrieval SHALL include citations (source ref, chunk id) or state insufficient context (AC-AI-5).
3. Retrieval SHALL respect the caller's scope capabilities (no results from sources the principal can't read).

### R4 Safety
1. Retrieved text SHALL be treated as untrusted data when passed to agents.
2. Ingestion limits SHALL bound file sizes, chunk counts and ingestion rate.

### R5 Publication
1. WHEN an article is published, THE system SHALL append `kb.article.published` with doc heads, enabling TimeMachine to show article versions.

### R6 Degradation
1. IF vector search extension fails to load, THEN THE system SHALL fall back to FTS-only retrieval and report it in `/status` (EXPERIMENTAL label for vector mode).
