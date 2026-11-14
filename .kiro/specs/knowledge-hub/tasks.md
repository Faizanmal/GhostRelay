# Implementation Plan: Knowledge Hub

- [ ] KH-01 [M] Deterministic chunker + PBT. needs F-05. _Requirements: R2_
- [ ] KH-02 [M] Source ingestion (Automerge articles, text/Markdown), `kb.source.added`, limits. needs K-08, K-09. _Requirements: R1, R4_
- [ ] KH-03 [M] FTS5 index and projection rebuild. needs KH-01, K-05. _Requirements: R2_
- [ ] KH-04 [M] Retrieval API with citations, scope filter, fts-only mode. needs KH-03. _Requirements: R3_
- [ ] KH-05 [S] Embedding job via Inference port, `(chunk, model digest)` storage. needs ER-03. _Requirements: R2_
- [ ] KH-06 [S] Vector search (after S-08), hybrid RRF. needs KH-05. _Requirements: R3, R6_
- [ ] KH-07 [C] PDF extraction (library validated first). needs KH-02. _Requirements: R1_
- [ ] KH-08 [M] Article publish event + UI hooks. needs K-08. _Requirements: R5_
- [ ] KH-09 [M] Scope leakage and untrusted-data tests. needs KH-04. _Requirements: R3, R4_
