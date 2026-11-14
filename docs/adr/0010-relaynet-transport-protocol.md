# ADR 0010 — RelayNet transport abstraction and protocol

Status: Accepted (2026-11-14)

## Decision
- All sync logic runs over an abstract authenticated `Duplex` of length-prefixed frames. Transports are plug-ins: WebSocket over TLS 1.3 (`ws`, `node:tls`), LAN TCP/TLS, in-memory (sim), and **bundle files** (sealed, importable offline).
- Frames v1: JSON with base64url binary fields (debuggable). A binary encoding is a possible v2 optimization if benchmarks demand it.
- Peer authentication: signed handshake transcript with device keys, channel-bound to the TLS exporter. Authentication gates data exchange scope only. All content is independently verified (INV-6).
- Sync is symmetric and stateless across sessions (restart from `HEADS`). Idempotent by construction.
- `FaultInjectingTransport` decorator is a first-class component for Blackout Labs and tests.
- Discovery: static peers always, mDNS candidate (spike S-06), QR peer exchange.
- Optional untrusted relay stores sealed bundles only (`UNIMPLEMENTED` until Phase 5).

## Alternatives
libp2p (rich transports, heavier, harder to bound security surface in 20 days), WebRTC data channels (NAT traversal but signaling needs infrastructure), gRPC (browser limitations).

## Consequences
We own the protocol (small). Strict limits and fuzzing are mandatory (ST-NET-*). Full spec: `docs/api/relaynet-protocol.md`.
