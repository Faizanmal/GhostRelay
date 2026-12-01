# Requirements: Knowledge Hub (organizational RAG)

## Introduction
Ingestion, indexing, retrieval and grounded answering over operational manuals, policies, SOPs, maintenance guides, inspection records, incidents and reports, with citations, permission filtering and an optional offline mode. The index is a derived projection. Architecture: ADR 0002, 0009, 0028; `docs/architecture/05` §4, `09` §6. Amended 2026-11-19 (ADR 0028): the pipeline runs on the hub (PostgreSQL full-text + pgvector); nodes use signed, downloaded collections.

## Requirements

### R1 Sources and versions
1. WHEN a user with `kb:write` uploads text, Markdown, HTML, CSV, JSON, PDF or DOCX, THE system SHALL store the bytes with their SHA-256, create a version, return before indexing finishes, and append an audit event.
2. WHEN the same document (or the same `source_ref`) receives different content, THE system SHALL create a new version; WHEN the content is identical to the latest version, THE system SHALL create nothing and say so.
3. THE system SHALL keep every version's text for history while only the current indexed version is searchable.
4. IF a file is unsupported, corrupt, encrypted, image-only or over a limit, THEN THE version SHALL be `failed` with a safe error message and no retry loop.
5. Records of other modules (incidents) SHALL be indexable under a stable `source_ref` and removable by it.
6. (UNIMPLEMENTED) Automerge articles and `kb.source.added` / `kb.article.published` ledger events (C-52).

### R2 Indexing
1. THE system SHALL chunk text deterministically along document structure; every chunk SHALL be an exact slice of the stored text; chunk ids SHALL be stable for identical input.
2. THE system SHALL index chunks for keyword search and, when an embedding provider works, store one embedding per `(chunk, model id)`.
3. IF the embedding provider fails, THEN THE system SHALL keep serving keyword results and retry embeddings later.
4. IF the model changes, THEN THE system SHALL keep serving keyword results while re-embedding on request.
5. WHEN a new version has chunks whose text is unchanged, THE system SHALL reuse their embeddings (incremental indexing).
6. Index tables SHALL not be synced between nodes.

### R3 Retrieval
1. THE query SHALL support `hybrid` (keyword + vector, reciprocal rank fusion), `keyword` and `vector`, optional reranking, and filters (collection, type, tags, site or zone, document, source reference, date), and SHALL report the mode that ran and why it degraded.
2. Every answer SHALL carry citations (document, version, heading, character range, quote) or state insufficient context (AC-AI-5).
3. THE system SHALL return only chunks of documents the caller may read: `kb:read` for general and `kb:read_restricted` for restricted documents, workspace-wide or on a site or zone and its descendants. Unreadable documents SHALL be indistinguishable from missing ones.
4. Answer sentences SHALL be copied from, or verified against, the cited sources; unsupported sentences SHALL be removed and counted.
5. THE system SHALL abstain when the evidence does not cover the question terms or does not contain an identifier named in the question.

### R4 Safety
1. Retrieved text SHALL be treated as untrusted data in answers, prompts, agent tools and workflow steps; the answer path SHALL have no tools and no write access.
2. Ingestion limits SHALL bound upload size, extracted characters, PDF pages, chunks per version and uploads per minute.
3. Cloud embedding or answer endpoints SHALL be refused unless the operator sets `GR_KB_ALLOW_OFF_NODE=true`.
4. Document text, embeddings and secrets SHALL NOT appear in logs.

### R5 Asynchronous processing and recovery
1. Ingestion SHALL run in a background task and in a separate worker, with leases so a crashed worker's job is reclaimed.
2. Transient errors SHALL retry with exponential backoff up to a maximum, then fail visibly; permanent errors SHALL fail at once; an operator SHALL be able to retry.
3. A new version SHALL replace the searchable index only when it is indexed.
4. The UI SHALL show per-version status, attempts and the last error.

### R6 Degradation
1. IF vector search is unavailable, THEN THE system SHALL fall back to keyword search and report it in `/status` (EXPERIMENTAL label for vector mode).

### R7 Deletion
1. WHEN a document or its source record is removed, THE system SHALL purge versions, bytes, text, chunks and embeddings and keep only a tombstone, and SHALL audit it. Deletion needs `kb:manage`.

### R8 Offline collections
1. WHEN a user with `kb:download` requests a collection, THE system SHALL export only documents the user may read and download, signed with the workspace key, expiring at the offline-grant TTL, with no floating-point values in signed data.
2. THE client SHALL verify signature, pinned key, workspace and expiry before use, and again on every load; a tampered or expired collection SHALL be deleted from the device.
3. Offline search and answers SHALL run on the device without network access and without a model.

### R9 Integration
1. GhostMind SHALL read passages through a read-only, permissioned tool, and findings SHALL cite them through the existing grounding check.
2. FieldOps SHALL show related passages next to assets, incidents, tasks, work orders and inspections, and SHALL offer indexing of an incident.
3. FlowEngine SHALL offer a knowledge lookup step with `found` and `notfound` branches; a lookup that sends the query to the hub SHALL require a dominating approval.

### R10 Interface
1. THE web interface SHALL provide library management (upload, versions, status, retry, delete), an assistant with citations and source viewer, and offline collection management, usable at 390 px width.

### R11 Evaluation
1. THE repository SHALL contain an original synthetic evaluation dataset and a script that measures retrieval (recall@k, MRR), answer fact accuracy, citation precision and validity, abstention, injection safety, version correctness and authorization, writing raw output under `docs/test-reports/`.
