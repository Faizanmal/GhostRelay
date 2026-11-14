# ADR 0005 — Automerge with signed change envelopes

Status: Accepted (2026-11-14). API shape subject to spike S-02.

## Context
Automerge JS 3.5.0 (checked on npm and the project's September 2026 update, 2026-11-14) offers `author` metadata on changes but **does not sign changes**. Signatures for provenance and revocation are described by the maintainers as upcoming work. Automerge actor ids are random per session and unauthenticated. Using raw Automerge sync with any enrolled-but-hostile peer would let it inject arbitrary changes.

## Decision
- Use `@automerge/automerge` for collaborative documents per ADR 0002.
- Every local change is wrapped in an **envelope**: `{docId, changeHash, devicePub, authDeps[], hlc, sig}` where `sig = Ed25519("ghostrelay/docchange/v1\0" || changeHash || docId || canonical(authDeps))`. `authDeps` gives the change a causal past in the ledger (design review C-04).
- Remote changes are applied only if their envelope verifies and `AuthCausal` over `closure(authDeps)` grants `append:doc.<kind>` for that device on that doc's ACL. Otherwise rejected before reaching Automerge.
- Sync uses Automerge's sync state machine with a pre-check wrapper (decode, verify each change, then `receiveSyncMessage`), with fallback to heads + `getChanges`/`applyChanges` exchange if the decode API proves unsuitable.
- Set the Automerge `author` to the device id as informational only. Authority never depends on it.
- Document lifecycle events and checkpoints (`doc.created`, `doc.checkpointed`, `doc.archived`) live in the ledger.
- Use `@automerge/automerge` directly, not `automerge-repo` (its network/storage adapters assume a trust model we replace). Revisit `automerge-repo` storage adapters only for the browser light node if they save effort without weakening verification.
- Keyhive (Ink & Switch access control layer) is not adopted: it has its own threat model and is pre-1.0 per the project's own updates. Re-evaluate post-hackathon.

## Alternatives
- Rely on transport authentication only: any authenticated peer could inject changes for docs it lacks rights on.
- Yjs: comparable, but Automerge's explicit change hashes and history model fit hash-linked verification better.
- Implement custom CRDTs: prohibited (instruction 4).

## Consequences
Extra storage per change (~100 bytes). Verification cost per change. Possible mismatch if Automerge sync messages bundle changes in an unexpected way (spike S-02).

## Validation
P-CONV-2, P-AUTHZ-5, P-TAMP-5. Spy tests around the adapter.
