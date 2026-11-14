# Blockers and Compute Recommendations

Record blockers with a technically sound alternative. Do not reduce scope silently.

| Date | Area | Blocker / need | Alternative or recommendation | Status |
| --- | --- | --- | --- | --- |
| 2026-11-14 | Compute: partition rig | Convergence and fault testing at realistic scale benefits from 5+ nodes on separate network stacks | Use the in-process simulator (`sim`) for ≥500 seeds on any machine. Add a Linux host or VMs (4+ cores, 16 GB RAM) or CI runners for the multi-process `rig`. Docker Desktop on Windows is a workable fallback | Recommendation. Dev machine specs not yet measured |
| 2026-11-14 | Compute: local inference | GhostMind/Edge evaluation needs a local model engine. Quality and latency depend on hardware | Recommend a machine with a 16–24 GB VRAM GPU for E2 profile evaluation. Until available: E0/E1 mode, recorded-response fake server (labeled), Sentinel (no LLM). No quality claims without recorded runs | Open. Dev machine GPU unknown (O-4) |
| 2026-11-14 | Demo hardware | Demo needs ≥2 full nodes and one phone light node | Use two laptops (or laptop + container) plus a phone. Phone PWA needs locally trusted TLS (S-07). Fallback: bundle import on phone, or second laptop browser | Open (O-1) |
| 2026-11-14 | Schedule | 20 days to deadline for full module scope | Tiered tasks (M/S/C), vertical-slice-first, parallel Kiro sessions, capability matrix reflects reality. Tier-C items may end as `UNIMPLEMENTED` with documented reason | Active risk |
| 2026-11-14 | Tooling | TypeScript 7.0.2 incompatible with typescript-eslint 8.72.2 peer range | Pin TypeScript 6.0.x (ADR 0001). Evaluate TS 7 type-check-only job | Resolved by decision |
| 2026-11-14 | Library maturity | Automerge has no built-in change signatures (3.5.0). sqlite-vec is pre-1.0 | Signed envelopes (ADR 0005). FTS-only fallback and `EXPERIMENTAL` label for vectors | Resolved by decision |
| 2026-11-14 | Verification | Mermaid diagrams written in Phase 0 not rendered by a tool | Task F-12 adds lint/render in CI | Open until F-12 |
| 2026-11-14 | Eligibility | Team and country eligibility unconfirmed (O-2) | Owner confirms against official Rules before submission | Open |
