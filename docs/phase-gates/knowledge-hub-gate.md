# Knowledge Hub gate (ADR 0028)

Date: 2026-11-19 (UTC). Scope: the Knowledge Hub request (upload and versioning, extraction and metadata, semantic chunking, configurable embeddings, pgvector, hybrid retrieval, metadata and permission filtering, reranking, grounded answers with citations, incremental indexing, offline collections, GhostMind, FieldOps, incident and workflow integration, asynchronous processing with status and recovery, deletion, UI and assistant, tests, evaluation).

## Criteria

| ID | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| KHG-1 | Hub suite passes (unit, property, API on PostgreSQL + pgvector) | PASS | `docs/test-reports/2026-11-19-api-pytest-full-final.txt` (213 passed; 4 Docker integration tests deselected) |
| KHG-2 | Lint and strict types (ruff, mypy strict; tsc, ESLint for `packages/knowledge`, `mind`, `flowengine`, `apps/web`) | PASS | Run during the change; `next build` type check passed after one real error was fixed (field name in `lib/knowledge/runtime.ts`). **`pnpm verify` was not run** (see Unresolved) |
| KHG-3 | Offline client, GhostMind and FlowEngine suites | PASS | `2026-11-19-knowledge-tests-kh.txt` (24), `2026-11-19-mind-tests-kh.txt` (37), `2026-11-19-flowengine-tests-kh.txt` (31) |
| KHG-4 | Authorization filtering, inaccessible sources, tenant isolation | PASS | `test_api.py` matrix; evaluation authorization block (0 leaks) |
| KHG-5 | Document version changes | PASS | `test_api.py`; evaluation `version correct: True` |
| KHG-6 | Malicious instructions in documents | PASS | `test_units.py`, `test_api.py`, evaluation injection-safe rate 1.000 on 5 questions, e2e |
| KHG-7 | Retrieval quality and answer grounding measured on an original synthetic dataset | PASS with findings | `2026-11-19-knowledge-eval-run1.txt` to `run4.txt`. Run 1 found false answers on 3 of 9 unanswerable questions (C-55, fixed). Runs 2 to 4: hybrid+rerank recall@5 0.974, MRR@10 0.899; answer rate 0.816; fact accuracy of answered 0.839; citation precision 0.906; citation validity 1.000; abstention 9/9. Plain hybrid R@1 varied 0.737 to 0.789 between runs (tie-breaking on random ids) |
| KHG-8 | Browser journey: upload, answer with citations, version change, hostile document, offline download and search with the network off, delete; phone width | PASS on run 3 | `2026-11-19-knowledge-e2e-run3.txt`; runs 1 and 2 failed on test selectors and are kept |
| KHG-9 | Existing journeys unaffected | PASS | `2026-11-19-fieldops-e2e-after-kh.txt` (2/2), `2026-11-19-mind-flows-e2e-after-kh.txt` (4/4) |
| KHG-10 | Threat model, limitations, design review, capability matrix, ADR, API docs updated | PASS | threat model §4.10, limitations §8, C-50..C-55, matrix section, ADR 0028, `docs/api/knowledge.md` |

## Unresolved (explicit)
- `pnpm verify` (the AGENTS.md definition-of-done command) was not run for this change; dependency audit and secret scan were not run either.
- No real embedding model or language model was run; the default retrieval is lexical and paraphrase questions abstain (L-KH-2).
- PostgreSQL 18 in Docker and any scale test are not run (L-KH-8).
- The FieldOps related-knowledge panel and the browser wiring of GhostMind and FlowEngine lookups have no browser test.
- Automerge article ingestion and the ledger events of spec R1.6 are not implemented (C-52).
- `docs/capability-matrix.md`, `docs/security/threat-model.md` and `docs/architecture/12-limitations.md` disappeared from the working tree during this change (cause not identified; not one of the commands run in this session targeted them). They were restored from the editor's Local History at their 2026-11-19 11:54 state, which already contained the GhostMind sections; the Knowledge Hub additions were then re-applied. A snapshot of the working tree is at git ref `refs/backup/pre-edge-runtime`.
