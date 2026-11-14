# Design: Knowledge Hub

## Package
`packages/knowledge`: `ingest/` (extractors, chunker), `index/` (FTS5, vector adapter), `retrieve/` (hybrid fusion, scope filter), `publish/`, `reindex/` (background jobs).

## Pipeline
```mermaid
flowchart LR
  SRC["Sources: Automerge articles, blobs, incident notes"] --> EXT["Extract text"]
  EXT --> CHK["Deterministic chunker (size, overlap, stable ids)"]
  CHK --> FTS[("kb_fts (FTS5)")]
  CHK --> EMB["Embedding via Inference port"]
  EMB --> VEC[("kb_vec (sqlite-vec, EXPERIMENTAL)")]
  Q["Query"] --> H["Hybrid retrieval: RRF over FTS + vector"]
  FTS --> H
  VEC --> H
  H --> CIT["Results with citations"]
```

## Vector store
`sqlite-vec` 0.1.9 (pre-1.0, no Windows ARM binaries per package metadata, 2026-11-14). Decision after S-08: load extension under better-sqlite3, otherwise FTS-only and optional brute-force cosine for small corpora.

## Chunk identity
`chunkId` stable from `(sourceHash, ordinal, chunker version)` so re-indexing is idempotent and citations remain meaningful.

## Scope
Retrieval joins against the caller's read capability set. Source metadata (site/zone) is stored on chunks.

## Testing
Deterministic chunker PBT (concatenation covers source, stable ids). Retrieval tests with fixtures and recorded embeddings (labeled as fixture). Scope leakage tests. Degradation tests. Index rebuild equality for FTS content.

## Dependencies
needs K-08, K-09, ER-03 (for embeddings), S-08.
