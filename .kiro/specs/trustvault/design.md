# Design: TrustVault

## Packages
- `packages/crypto`: `sign`, `verify`, `sha256`, `jcs`, `aeadSeal/Open`, `x25519`, `randomBytes`. Wrappers over `@noble/curves` 2.4.0, `@noble/hashes` 2.4.0, `@noble/ciphers` 2.4.0. Known-answer tests vs RFC 8032/8785.
- `packages/trustvault`: see `docs/architecture/01` §3.

## Key types
`LedgerEventHeader`, `LedgerEvent`, `DocChangeEnvelope`, `AuthorityState` (folded identity state), `Verdict`.

## Algorithms
- **Verify pipeline**: size → schema → hash → signature → chain → deps → AuthCausal → payload (see `docs/architecture/04` §4.1).
- **Authority fold**: process identity events in the closure in linearized order. Concurrent identity events resolved by deny-overrides and admin M-of-N rules. Memoize by frontier hash to avoid recomputation.
- **Linearizer**: Kahn's algorithm with priority queue on `(hlc.wall, hlc.ctr, deviceId, eventId)`.
- **Merkle**: RFC 6962-style leaf/node domain separation. Decision (vetted lib vs minimal) at S-04.
- **Key custody**: `KeyStore` port. Implementations: encrypted keyfile (argon2id/scrypt + XChaCha20-Poly1305) and test keystore. OS keystore integration is `EXPERIMENTAL`.
- **Sequence allocation**: `seq` and `prev` are read and committed in the same SQLite `BEGIN IMMEDIATE` transaction as the event insert. Signing occurs inside the transaction (key use guard) so a crash cannot produce a signed-but-unrecorded event that later conflicts. The signed event bytes are not exposed before commit.

## Reference model
`packages/trustvault/test/reference/authority.ts`: naive evaluator re-deriving authority by scanning all ancestors per event (slow, simple). PBT compares.

## Data
Tables in `docs/architecture/05` §1–2. Migrations under `packages/trustvault/migrations/`.

## Errors
`IntegrityError` (hash/sig/chain), `AuthzError`, `ValidationError`, `ConflictError` (equivocation). Never leak key material.

## Testing
Property tests P-TAMP-1..4, P-AUTHZ-1,3,7,8,9, P-IDEM-1, P-REPL-1, P-SYS-2 (crash). Security tests ST-ID-*, ST-LED-*, ST-CLK-*, ST-EVI-1. Perf benchmark for append and verify.

## Evidence and key lifecycle (2026-11-18, ADR 0026)
Implemented in `packages/trustvault` on top of the kernel (no `packages/crypto`; the kernel codec wraps @noble). Modules: `merkle` (RFC 6962), `audit` (chain audit, checkpoints, consistency), `store` (content-addressed), `manifest`/`package` (signed manifests, witness paths), `trust`/`verify` (offline verifier, four states), `bundle` (XChaCha20-Poly1305, scrypt or X25519), `keys`/`rotation-cert` (keyfiles, rotation, replacement), `custody`, `devices` (inspection, reconciliation), `alerts`, `cli-core`. Normative formats: `docs/security/trustvault-crypto-spec.md`. Lifecycle and recovery: `docs/security/key-lifecycle.md`.

## Status labels
All `UNIMPLEMENTED` until tests pass. Key custody via OS keystore starts `EXPERIMENTAL` or stays `UNIMPLEMENTED`.

## Dependencies
needs F-05. Blocks K-*, RN-*, all domain modules.
