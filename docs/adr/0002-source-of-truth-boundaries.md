# ADR 0002 — Source-of-truth boundaries

Status: Accepted (2026-11-14)

## Context
The product needs both an auditable record (signed, attributable, tamper-evident) and collaborative editing that merges offline. Using one mechanism for both either makes audits unreliable (CRDT history is not an authority log) or makes collaboration hard (ledger events are poor for text).

## Decision
Three authoritative stores with disjoint responsibility, plus derived projections:
1. **Ledger**: facts, decisions, authority, approvals, workflow progress, registry and checkpoints of documents.
2. **Automerge documents**: collaborative content only.
3. **Content-addressed blobs**: large immutable bytes.
Each field of every entity has exactly one authority (table in `docs/architecture/00-overview.md` §4). Everything else is derived and rebuildable. A convention linter rejects authority-bearing field names in Automerge schemas.

## Alternatives
- Everything in Automerge: no per-change authorization or audit semantics, actor ids unauthenticated.
- Everything in the ledger: text collaboration becomes event spam, merges poorly.
- Separate "audit log" copy: creates two truths, forbidden by INV-4.

## Consequences
Application code that needs both (task with text) writes both and must use the ledger for any state transition. Slightly more code in modules. Clear review rule: "Where is the authority for this field?"

## Validation
Design review C-01. Tests: schema-lint test (K-12), ownership table contract tests per module.
