# TrustVault API (implemented, ADR 0026)

Package `@ghostrelay/trustvault` (browser-safe) and `@ghostrelay/trustvault/node` (file adapters). Formats and verification rules: `docs/security/trustvault-crypto-spec.md`. Events: `docs/api/events-catalog.md` § TrustVault v1. Errors are `TrustVaultError` with `code` ∈ `IntegrityError`, `ValidationError`, `DecryptError`, `LimitExceeded`, `AuthzError`, `NotFound`; messages never contain secrets.

## Registration

```ts
const registry = defaultRegistry().register(...trustVaultEvents(workspaceId));
```

## Verification and audit

| Function | Purpose |
| --- | --- |
| `auditEvents(ws, events)` | Re-verify every event from raw records; report chain gaps, broken links, forks, foreign-workspace events |
| `createCheckpoint({workspaceId, events, signer})` | Signed RFC 6962 checkpoint over the cut at the current frontier |
| `verifyCheckpointSignature(cp)`, `verifyCheckpointAgainst(cp, events)` | Signature; recompute root and size from events |
| `proveInclusion(cp, events, id)`, `verifyEventInclusion(cp, id, proof)` | Merkle inclusion proof |
| `checkpointConsistency(older, newer, events)` | `consistent`, `inconsistent` (truncation, rewrite, rollback) or `unknown` (missing events) |
| `verifyEvidencePackage(pkg, files, {anchors})` | Independent verifier: per event, file, manifest and checkpoint state ∈ valid, invalid, unknown-trust, revoked-device (`missing` for absent file bytes); overall = worst |
| `verifiedHistory`, `verifyEvidencePack`, `evidenceMatches`, `separationOfDuties` | Pre-ADR 0026 helpers used by FieldOps (unchanged) |

## Evidence

| Function | Purpose |
| --- | --- |
| `new EvidenceStore(backend, maxBytes?)` | `put`, `read` (`ok`, `missing`, `corrupt`), `get` (verified, throws), `has`, `remove`, `audit` |
| `MemoryBlobBackend`, `FileBlobBackend(dir)` (node) | Storage backends (file: sharded by address prefix, atomic writes) |
| `buildEvidencePackage({kernel, signer, actor, anchors, subject, select, store?, describe?})` | Package with trust chain, witness paths, custody records, checkpoint, proofs and signed manifest. Returns `{pkg, files, missing}` |
| `recordManifest(kernel, manifest)` | Append `evidence.manifest.recorded` |
| `signManifest`, `verifyManifest`, `parsePackage(text)` | Manifest primitives; size-limited, schema-validated parser |
| `sealBundle(pkg, files, key)`, `parseBundle(text)`, `openBundle(bundle, secret, expectedWorkspace?)` | Encrypted bundles. `key`: `{kind:"passphrase", passphrase, cost?}` or `{kind:"recipient", publicKey}` |
| `recipientKeyPair()` | X25519 key pair for recipient bundles |
| `recordCustody(kernel, input)`, `custodyHistory(kernel, sha256)` | Chain of custody with break detection |

## Devices, keys and alerts

| Function | Purpose |
| --- | --- |
| `inspectDevices(kernel, anchors)` | Status, roles, fingerprint, removals, rotation links, equivocation, VALID/SUSPECT counts |
| `reconcileRevocations(kernel)` | Per removal: the removed device's concurrent (SUSPECT) events and affected aggregates |
| `rotateDeviceKey({admin, oldSigner, newSigner, actor, label})` | Admit new key, record certificate, remove old key |
| `replaceDevice({admin, lostDevice, replacement, actor, roles, reason, label})` | Remove then admit (lost or compromised device) |
| `generateSeed`, `sealKeyfile`, `openKeyfile`, `rewrapKeyfile`, `redactSecrets` | Keyfiles and log hygiene; `writeKeyfile`/`readKeyfile` in `./node` |
| `detectAlerts(kernel, {store?, trustedCheckpoint?, currentCheckpoint?})`, `raiseAlerts`, `acknowledgeAlert`, `listAlerts` | Security alerts with deterministic ids |
| `keyFingerprint(kid)`, `isKid(text)` | Identifier helpers |

## CLI

Build: `pnpm --filter @ghostrelay/trustvault build` (bundles `dist/trustvault-cli.mjs`, no runtime dependencies).

```
node packages/trustvault/dist/trustvault-cli.mjs verify <file> [--anchors kid=actor,...]
     [--passphrase-env NAME | --recipient-key-env NAME] [--expect-workspace WS] [--json]
node packages/trustvault/dist/trustvault-cli.mjs fingerprint <kid>
```

Exit codes: 0 overall `valid`; 1 any other state; 2 usage or input error (including wrong passphrase). Secrets are read from the named environment variables only.

## Web

`/verify` in `apps/web`: choose a bundle or package, optional passphrase, pinned anchors and loose evidence files. Verification runs in the browser tab; nothing is uploaded (checked by `e2e/verify.spec.ts`, which also verifies with the browser offline).
