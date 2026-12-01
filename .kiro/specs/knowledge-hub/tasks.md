# Implementation Plan: Knowledge Hub

Status 2026-11-19: implemented per ADR 0028. Evidence in `docs/test-reports/` and `docs/phase-gates/knowledge-hub-gate.md`.

- [x] KH-01 [M] Deterministic chunker + property tests. _Requirements: R2_ (`tests/knowledge/test_chunking.py`)
- [x] KH-02 [M] Upload, versions, extraction (text, Markdown, HTML, CSV, JSON, PDF, DOCX), limits, audit. _Requirements: R1, R4_
- [x] KH-03 [M] Keyword index (PostgreSQL full-text) and rebuild from stored text. _Requirements: R2_
- [x] KH-04 [M] Retrieval API with citations, permission and metadata filters, rerank. _Requirements: R3_
- [x] KH-05 [S] Embedding port: hashing-v1 and OpenAI-compatible; per `(chunk, model)` storage; reindex. _Requirements: R2_ (OpenAI-compatible tested with an HTTP double only)
- [x] KH-06 [S] pgvector search, hybrid RRF, degradation. _Requirements: R3, R6_ (EXPERIMENTAL label)
- [x] KH-07 [C] PDF and DOCX extraction. _Requirements: R1_ (text PDFs only)
- [ ] KH-08 [M] `kb.article.published` ledger event and Automerge article ingestion. _Requirements: R1.6_ UNIMPLEMENTED (C-52)
- [x] KH-09 [M] Authorization leakage, hostile-instruction and tampering tests. _Requirements: R3, R4, R8_
- [x] KH-10 [M] Asynchronous jobs: leases, backoff, retry, worker CLI, incremental embedding reuse. _Requirements: R5_
- [x] KH-11 [M] Source-grounded answers: extractive and verified generative; evidence gate. _Requirements: R3_
- [x] KH-12 [M] Signed offline collections, TypeScript client, device store, offline search. _Requirements: R8_
- [x] KH-13 [M] GhostMind tool and source kind; FieldOps related panel and incident indexing; FlowEngine node, template and port selection. _Requirements: R9_
- [x] KH-14 [M] Web interface: library, assistant, offline; Playwright journey and phone width check. _Requirements: R10_
- [x] KH-15 [M] Synthetic evaluation dataset and measurement script. _Requirements: R11_
- [ ] KH-16 [S] Run the evaluation with a real embedding model and a cross-encoder reranker (needs model hardware, `docs/blockers.md`).
- [ ] KH-17 [S] Run the suite and a scale test on PostgreSQL 18 + pgvector 0.8.7 in Docker (`docs/blockers.md`).
