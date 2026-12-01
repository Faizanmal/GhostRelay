# Knowledge Hub API (ADR 0028)

Status: REAL on PostgreSQL 17.5 (PGlite) with pgvector. All routes: session cookie + `x-gr-csrf` on writes, workspace in the path, JSON, RFC 9457 problem details. The authoritative schema is the generated `packages/contracts/openapi.json` (tag `knowledge`).

Base: `/v1/workspaces/{workspace_id}/knowledge`

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `POST /documents` | `kb:write` (on the site or zone if set) | Upload (`content_base64` or `content_text`). 202. Same `source_ref` creates a new version. Identical content returns `unchanged: true` |
| `GET /documents` | any read | List with filters `collection`, `doc_type`, `status`, `q`, `limit`, `offset` |
| `GET /documents/{id}` | read access to that document | Metadata and latest version. 404 if missing or not readable |
| `PATCH /documents/{id}` | `kb:write` | Title, type, collection, classification, site or zone, tags |
| `DELETE /documents/{id}` | `kb:manage` | Purge versions, bytes, text, chunks, embeddings. Tombstone remains |
| `POST /documents/{id}/versions` | `kb:write` | New version |
| `GET /documents/{id}/versions` | read | Versions with job state, attempts, last error |
| `GET /documents/{id}/versions/{n}/text` | read | Extracted text of a version (history is kept) |
| `POST /documents/{id}/versions/{n}/retry` | `kb:write` | Re-queue a failed version or failed embeddings |
| `POST /sources`, `DELETE /sources?source_ref=` | `kb:write`, `kb:manage` | Index or remove a record owned by another module |
| `POST /search` | any read | Hybrid, keyword or vector search with filters and rerank |
| `POST /ask` | any read | Grounded answer with citations, or `insufficient_context` |
| `GET /status` | any read | Counts, job states, embedding provider (`semantic` flag), vector mode (`EXPERIMENTAL`), reranker, answer mode |
| `GET /collections` | any read | Collections the caller may read, with counts |
| `POST /collections/{name}/bundle` | `kb:download` and read access | Signed offline collection |
| `POST /process` | `kb:manage` | Run queued ingestion and embedding for the workspace now |
| `POST /reindex` | `kb:manage` | Re-embed current versions that use another model |

## Permissions
`kb:read` (general documents), `kb:read_restricted`, `kb:write`, `kb:manage`, `kb:download`. Grants may be workspace-wide or on a site or zone (descendants included). Documents without a site or zone need a workspace-wide grant. Default roles (`rbac.SYSTEM_ROLES` and migration 0003 agree): owner and admin all five; operator `kb:read`, `kb:read_restricted`, `kb:write`, `kb:download`; field `kb:read`, `kb:download`; viewer `kb:read`; auditor `kb:read`, `kb:read_restricted`.

## Search response
`mode` is what actually ran (`hybrid`, `keyword`, `vector`); `degraded_reason` explains a fallback; each hit has `keyword_rank`, `vector_rank`, `vector_similarity`, `fused_score`, `rerank_score`, `flags` (`possible-injection:*`).

## Ask response
`status` (`answered` | `insufficient_context`), `answer` (sentences with `[n]` markers), `sentences[].citations`, `citations[]` (`document_id`, `version`, `heading`, `start_char`, `end_char`, `quote`), `mode` (`extractive` | `generative`), `coverage`, `dropped_ungrounded`, `excluded_flagged`. The quote is an exact substring of the stored text of that version at the given range.

## Errors
404 for missing, foreign-tenant and unreadable objects; 403 for missing write or manage permission; 413 over the size limit; 422 validation (also unsupported filenames, bad base64, conflicting content fields); 429 upload rate limit.

## Audit actions (hash-chained, workspace-signed)
`kb.document.created`, `kb.version.created`, `kb.document.updated`, `kb.version.indexed`, `kb.version.failed`, `kb.version.retried`, `kb.index.reindex_requested`, `kb.document.deleted`, `kb.bundle.exported`. Details carry ids, counts and hashes, never document text.

## Signed bundle
`manifest_json` (canonical JSON string, no floats; embeddings are int8 with scale 127), `signature` (Ed25519 over `"ghostrelay/kb-bundle/v1\0" || utf8(manifest_json)`), `key_id`, `public_key`, `manifest_sha256`. Manifest fields: `format`, `workspace_id`, `collection`, `generated_at`, `expires_at`, `generated_for`, `embedding_model`, `embedding_dim`, `embedding_scale`, `chunker`, `documents[]`.

## Configuration (`GR_` environment)
`KB_MAX_UPLOAD_BYTES` (5,000,000), `KB_MAX_CHUNKS_PER_VERSION`, `KB_MAX_UPLOADS_PER_MINUTE`, `KB_CHUNK_TARGET_CHARS`, `KB_CHUNK_OVERLAP_CHARS`, `KB_AUTO_PROCESS`, `KB_WORKER_LEASE_SECONDS`, `KB_RETRY_BACKOFF_SECONDS`, `KB_EMBEDDING_PROVIDER` (`hashing` | `openai_compatible`), `KB_EMBEDDING_MODEL`, `KB_EMBEDDING_DIM`, `KB_EMBEDDING_BASE_URL`, `KB_EMBEDDING_API_KEY`, `KB_EMBEDDING_LOCALITY`, `KB_ANSWER_*` (same pattern, default `extractive`), `KB_ALLOW_OFF_NODE`. Worker: `ghostrelay-api kb-worker [--once] [--interval 5]`.
