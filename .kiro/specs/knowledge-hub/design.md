# Design: Knowledge Hub

Authoritative decisions: ADR 0028. This file is the map.

## Packages
- `services/api/src/ghostrelay_api/knowledge/`: `extract.py`, `chunking.py`, `embeddings.py`, `ingest.py` (jobs), `retrieve.py` (hybrid), `rerank.py`, `answer.py`, `access.py` (permission SQL), `store.py` (documents, versions, deletion), `bundle.py` (offline export), `safety.py`, `routes.py`, `worker.py`.
- `packages/knowledge`: `client.ts` (typed API), `bundle.ts` (verification, key pinning), `offline.ts` (BM25 + vectors + extractive answers), `dexie.ts` (device store), `embed.ts`, `text.ts` (parity with the hub), `integrations.ts` (pure glue for the composition root).
- `apps/web`: `lib/knowledge/runtime.ts` (link, offline index, lookup), `components/knowledge/*`, pages `/knowledge` and `/knowledge/[id]`; wired into `lib/mind/runtime.ts` and `lib/flows/runtime.ts` and the FieldOps record panel.

## Pipeline
```mermaid
flowchart LR
  UP["Upload (kb:write)"] --> V[("kb_document_versions: bytes, hash, job state")]
  V --> W["Worker or background task: claim with lease"]
  W --> EXT["Extract text"]
  EXT --> CHK["Deterministic chunker"]
  CHK --> C[("kb_chunks: tsvector + vector")]
  C --> EMB["Embedding provider (hashing-v1 or openai-compatible)"]
  EMB --> C
  Q["Query + caller grants"] --> F["Permission and metadata filter (SQL)"]
  F --> K["Keyword leg"]
  F --> VEC["Vector leg"]
  K --> RRF["Reciprocal rank fusion"]
  VEC --> RRF
  C --> K
  C --> VEC
  RRF --> RR["Rerank (heuristic-v1)"]
  RR --> ANS["Answer: extractive or verified generative"]
  RR --> HITS["Passages"]
  ANS --> CIT["Citations: document, version, range, quote"]
  C --> B["Signed bundle (kb:download)"]
  B --> DEV["Device: verify, pin, IndexedDB, offline search"]
```

## Data
`kb_documents` (metadata, classification, site or zone, tags, source reference, current and latest version), `kb_document_versions` (bytes, extracted text, job state, metadata), `kb_chunks` (derived). RLS on all three. `kb_claim_job` and `kb_pending_embeddings` (SECURITY DEFINER, ids only).

## Job state machine
`queued → processing → indexed`; `processing → queued` (transient, backoff) or `failed`; `failed → queued` (retry). Embedding state is separate: `pending → done | failed`, `skipped` for superseded versions.

## Authorization
`Access` is computed from the caller's grants; its SQL predicate is part of every statement that reads documents or chunks. Writing needs `kb:write` on the target and read access to the classification. Offline export additionally needs `kb:download` per document.

## Testing
Chunker properties; extraction (PDF, DOCX, HTML, entity-expansion DOCX); embedding and reranking units; grounding gate and injection handling units; API tests on PostgreSQL with pgvector (lifecycle, versions, incremental reuse, authorization matrix across roles, sites and tenants, deletion, failure recovery, leases, embedding outage, reindex, hostile queries, bundles); offline client (cross-language parity, signature tampering property, key pinning, expiry, at-rest tamper); GhostMind and FlowEngine integration tests; Playwright journey; evaluation script.

## Dependencies
needs ADR 0020 (RLS, RBAC), ADR 0019 (pgvector), ADR 0027 (GhostMind), ADR 0025 (FlowEngine).
