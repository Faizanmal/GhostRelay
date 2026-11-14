# ADR 0006 — Crypto suite and canonical encoding

Status: Accepted (2026-11-14)

## Context
We need signatures, hashing, key agreement, authenticated encryption and canonical serialization, in Node and in browsers, without writing primitives.

## Decision
Suite `v1`:
- Signatures: **Ed25519** via `@noble/curves` (2.4.0, audited, MIT, provenance-attested on npm).
- Hash: **SHA-256** via `@noble/hashes` (2.4.0). Domain separation tags on every signed context.
- Key agreement: **X25519** (`@noble/curves`). AEAD: **XChaCha20-Poly1305** via `@noble/ciphers` (2.4.0).
- KDF for key files: scrypt or argon2id from `@noble/hashes` with parameters recorded in the key file header.
- Randomness: platform CSPRNG (`crypto.getRandomValues`) only.
- Canonical encoding for signed structures: **JCS (RFC 8785)**. Signed headers and payloads restrict values to strings, booleans, null, arrays, objects and **safe integers**. Decimals are scaled integers or strings. Floats are forbidden in signed data (design review C-11). Enforced by schemas and a property test.
- No custom cryptography. A wrapper package (`@ghostrelay/crypto`) exposes a small typed API so primitives can be swapped (for example to libsodium or Node's built-in `crypto`) behind tests.

## Alternatives
- libsodium-wrappers: excellent, but WASM + larger API surface and no tree-shaking. Kept as the swap target.
- Node `crypto` Ed25519: no browser parity, so the shared core can't use it exclusively. May be used in Node as an optimization behind the wrapper, with cross-implementation tests.
- Deterministic CBOR (RFC 8949 §4.2): better binary, but harder to debug. May be introduced as suite `v2`.

## Consequences
Pure JS crypto is slower than native but adequate for the target rates. Benchmarks (Phase 1) record actual numbers. Library 2.x APIs use ESM and Uint8Array only.

## Validation
Known-answer tests from RFC 8032 vectors, cross-check against Node `crypto` in tests, bit-flip property tests (P-TAMP-1), JCS vectors from RFC 8785 appendix.
