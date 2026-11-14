# Architecture Invariants (summary, always apply)

Full docs: `docs/architecture/`, ADRs in `docs/adr/`, properties in `docs/architecture/13-correctness-properties.md`, contradictions register in `docs/architecture/14-design-review.md`.

1. **Ledger** (signed, per-device hash chains forming a causal DAG) is the only source of truth for facts, decisions, approvals, identity and authority. **Automerge** holds collaborative content only. **Blobs** are content-addressed. Everything else is a rebuildable projection. Each field has exactly one authority.
2. No global consensus. Conflicts resolve by CRDT semantics or deterministic ledger-recorded rules. Exactly-once across partitions is not promised.
3. Authorization is `AuthCausal` (pure function of the event's causal past) plus monotone `Suspicion` (concurrent revocation). Deny-overrides. Human approvals and all T2+ events need a human-device `attest`. Agents can never approve.
4. Automerge changes are applied only with a valid signed envelope (`authDeps` gives it a ledger causal past).
5. Wall clocks are untrusted. Use HLC and `T_ref`. Timers need clock and `T_ref`.
6. Projections fold the deterministic linearization and rewind on late events. Effects come only from the keyed outbox, never from replay, rewind, or TimeMachine forks.
7. Signed data contains no floats (safe integers, strings, booleans, null, arrays, objects). JCS canonicalization.
8. Simulated data carries `simulated: true` end to end and a visible `SIMULATED` label.
9. Module boundaries: packages depend downward only (core-types → crypto → trustvault → kernel → relaynet/modules). Modules never import each other or read each other's tables.
10. Before writing code that touches a boundary, re-read the relevant doc. If the code needs a design change, update the doc and the contradiction register first.

Spec-first: implement from `.kiro/specs/<feature>/tasks.md` in order, respecting `needs` dependencies. Update the capability matrix and evidence docs in the same change.
