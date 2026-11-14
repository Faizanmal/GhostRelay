# ADR 0017 — Light-node key custody

Status: Accepted (2026-11-14). Subject to spike S-03.

## Decision
- Browser light nodes generate Ed25519 keys with WebCrypto as **non-extractable** `CryptoKey` stored in IndexedDB where the browser supports Ed25519 for `generateKey` with `extractable=false`.
- Fallback: `@noble/curves` key stored encrypted in IndexedDB under a passphrase-derived key, with a visible warning, shorter lease, and T2+ capabilities disabled unless the device additionally holds a hardware-backed or non-extractable key.
- T2+ operations require explicit per-action user presence (confirm dialog showing params hash and taint sources).
- Command Center on a hub is a *client* of the local API. Human approvals from Command Center require an `attest` from the human's own device (PWA, CLI or desktop signer), never from the hub.

## Alternatives
WebAuthn passkeys as signers (not Ed25519-compatible for ledger signatures without a conversion layer, noted for future), server-side signing (violates C-05).

## Consequences
Support matrix per browser documented after S-03. Demo plan accounts for the fallback.
