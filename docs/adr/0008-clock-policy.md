# ADR 0008 — Hybrid logical clocks and clock-uncertainty policy

Status: Accepted (2026-11-14)

## Decision
- Every event has an HLC `{wall: ms, ctr: uint}` (Kulkarni et al. 2014 update rules). HLC provides causal-consistent monotone timestamps near wall time.
- `T_ref(e) = max(e.hlc.wall, max hlc.wall in causalPast(e))` is the reference time for lease/grant/approval expiry evaluation.
- Future-dating bound: events with `hlc.wall > max(localClock, T_ref_local) + 5 min` (configurable) are quarantined as `future-dated` and re-evaluated as time advances.
- Peer skew estimation at handshake (round-trip midpoint), displayed in UI. Not used for authorization.
- Wall clock is advisory in the UI. Audit views show both HLC and local ingestion time.
- Timers need `localClock >= fireAt` **and** `T_ref >= fireAt`.
- All code reads time via the `Clock` port. Simulation injects skew and drift.

## Alternatives
Lamport clocks (no wall relation), vector clocks (size grows), TrueTime-style bounded uncertainty (no hardware).

## Consequences
Safety does not depend on clocks. Liveness features (timers, leases) do and are documented (L-CK-*).

## Validation
Property: HLC monotonic per device and respects causality. Simulation with skew up to hours. ST-CLK-1/2.
