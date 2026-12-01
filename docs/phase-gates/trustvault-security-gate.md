# TrustVault security and evidence gate (Phase 1 scope, ADR 0026)

Date: 2026-11-18. Scope: the TrustVault capabilities requested for this phase (signed event verification, tamper-evident audit, content-addressed evidence, encrypted bundles, device trust inspection, manifests, custody, key rotation, revocation reconciliation, security alerting, verification interface, threat model, scans). This file does not close the whole Gate 1 (`docs/roadmap.md` §4); the Gate 1 criteria it touches are listed at the end.

## Criteria

| ID | Criterion | Result | Evidence |
| --- | --- | --- | --- |
| TVG-1 | Package builds, strict typecheck and lint pass | PASS | `pnpm exec tsc`, `eslint` clean on 2026-11-18; CLI bundle built (`dist/trustvault-cli.mjs`) |
| TVG-2 | Unit, integration and property tests pass | PASS | `docs/test-reports/2026-11-18-trustvault-tests.txt`: 7 files, 40 tests. Properties: event tamper (1000 runs), package mutation (1000), Merkle inclusion (1000), ciphertext bit flip (100) |
| TVG-3 | Known-answer tests for the Merkle tree | PASS | RFC 6962 / Certificate Transparency roots for 0..8 leaves in `merkle.test.ts` |
| TVG-4 | Verifier reports valid, invalid, unknown-trust and revoked-device correctly, end to end | PASS | `verify.test.ts`; browser journey `docs/test-reports/2026-11-18-trustvault-verify-e2e.txt` (3/3 on run 2; run 1 failed on a test selector, recorded); CLI `docs/test-reports/2026-11-18-trustvault-cli-smoke.txt` (exit 0 valid, 1 unknown-trust, 1 invalid, 2 foreign workspace) |
| TVG-5 | Verification needs no network | PASS | e2e verifies a bundle with the browser context offline and asserts no requests left 127.0.0.1 |
| TVG-6 | Threat model covers malicious peers, compromised devices, forged events, replay, oversized packets, unauthorized sync, cross-tenant exposure | PASS | `docs/security/threat-model.md` §4.8, TV-TM-1..12 mapped to tests; TV-TM-9 and 11 PARTIAL, TV-TM-12 OPEN |
| TVG-7 | Dependency scan and secret scan run, results recorded | PASS with findings | `docs/test-reports/2026-11-18-trustvault-security-scans.txt`. `pnpm audit`: 1 moderate (minimatch ≥7 <11.0.1 via `apps/web > eslint-config-next`, dev tooling; not in TrustVault's tree, which has minimatch 3.1.5). gitleaks 8.30.1: history clean; working tree had 2 false positives on a comment, reworded, then clean |
| TVG-8 | Licenses of new runtime dependencies are OSI-approved | PASS | `@noble/ciphers`, `@noble/curves`, `@noble/hashes`, `zod`: MIT |
| TVG-9 | Downstream packages still pass | PASS | turbo typecheck, lint and test for kernel, relaynet, flowengine, fieldops, web: 18/18 tasks on 2026-11-18 |
| TVG-10 | Key lifecycle, recovery and secret management documented | PASS | `docs/security/key-lifecycle.md` |
| TVG-11 | Canonical serialization, key ids, algorithms and verification rules defined | PASS | `docs/security/trustvault-crypto-spec.md` |
| TVG-12 | Honest wording: no claim that browser storage is hardware-backed, that signatures prove facts, or that local logs are immutable | PASS | Crypto spec §7, key lifecycle §1, limitations L-TV-1..3, verifier output `scope` notes, `/verify` page text. Checked by reading |
| TVG-13 | Remaining security limitations documented | PASS | `docs/architecture/12-limitations.md` §6 (L-TV-1..12), design review C-40..C-43, blockers (hardware keys, local secret scanner) |

## Unresolved (explicit)

- **No UI** for device trust inspection, key rotation or security alerts in the Command Center (TV-25). They are library functions with tests.
- **Checkpoints are not exchanged** between peers automatically, and no node pins a trusted checkpoint yet (TV-26). Freshness of a package therefore cannot be established offline (L-TV-6).
- **Hardware-backed keys** are not implemented (TV-27, `docs/blockers.md`).
- **Human-device attestation (`attest`)** for T2+ actions is not implemented (C-05, C-43). Rotation and replacement are admin-only ledger events.
- **Crypto-shredding** (TV-14) is not implemented.
- **Anchor key compromise** cannot be recovered within a workspace (TV-TM-12, L-TV-7).
- **The `/verify` page** opens passphrase bundles only, runs on the main thread (L-TV-11), and was tested on Chromium only.
- **The pre-existing moderate advisory** (minimatch in Next's ESLint config) is not fixed here; it is dev tooling and waits on an `eslint-config-next` update.
- **`pnpm verify`**: all steps PASS in `docs/test-reports/2026-11-18T20-58-07-verify.md` (turbo steps were cache replays of the preceding run, which executed and passed them; that run failed contracts and e2e only because `uv` was not on PATH: `2026-11-18T20-56-22-verify.md`).

## Gate 1 criteria touched

| Gate 1 ID | Status after this change |
| --- | --- |
| G1-3 Crypto known-answer tests | Merkle vectors added here. RFC 8032 / 8785 vectors live in `packages/trust` and the kernel suites (not re-audited here) |
| G1-4 Ledger properties with ≥ 1000 runs | Tamper detection property at 1000 runs here. P-TAMP-2/3, P-IDEM-1, P-REPL-1 are kernel properties; their run counts are not re-checked here |
| G1-8 Spikes S-01, S-04 | S-04 resolved (ADR 0026). S-01 not addressed |
