# ADR 0022: RelayNet transports, authenticated sessions, bundles and optical transfer

Status: Accepted (2026-11-14). Refines ADR 0010 and `docs/api/relaynet-protocol.md` (v1 design). Builds on ADR 0021 (kernel).

## Context

RelayNet must sync the Ghost Kernel ledger over very different links: cloud WebSocket, a LAN edge node, browser-to-browser WebRTC, QR codes and portable files. The protocol design assumed TLS channel binding (`tlsExporter`) and recipient X25519 keys for bundles. Browsers expose neither a TLS exporter nor X25519 operations on the non-extractable WebCrypto Ed25519 device keys from ADR 0020.

Versions checked on the npm registry on 2026-11-14: `ws` 8.23.0 (MIT), `qrcode` 1.5.4 (MIT), `jsqr` 1.4.0 (Apache-2.0), `@noble/ciphers` 2.4.0 (MIT).

## Decision

1. **Package** `packages/relaynet` depends on `@ghostrelay/kernel/core`. It contains frames, session, sync engine, transports, bundles, QR codec, discovery and a Node edge node.
2. **Link abstraction.** Every transport provides a message `Link { send(bytes), onMessage, onClose, close }` plus a descriptor of what it needs:

   | Transport | Internet | LAN | Manual pairing | Optical | Discovery |
   | --- | --- | --- | --- | --- | --- |
   | `websocket-cloud` | required | no | no (configured URL) | no | no |
   | `websocket-edge` | no | required | no (URL or QR) | no | UDP multicast beacon between Node edge nodes; browsers enter the URL |
   | `webrtc` | no (no STUN/TURN; host candidates only) | same machine or LAN | yes (offer/answer codes) | optional (codes as QR) | no |
   | `qr` (single and animated) | no | no | yes | yes | no |
   | `bundle` (encrypted file) | no | no | yes (key code or passphrase) | no | no |
   | `loopback` | no | no | no | no | tests only |

3. **Handshake (SIGMA-style, replaces TLS exporter binding).**
   - Each side sends `HELLO {v, ws, dev, actor, eph (X25519), nonce, caps, limits, proof?}`.
   - `transcript = SHA-256(canonical({i: helloI, r: helloR}))`.
   - Each side sends `AUTH {sig}`, where `sig = Ed25519(dev, "ghostrelay/hs/v1\0" || transcript || role)` and role is `I` or `R`.
   - A peer is accepted only when its device is a member at the receiver's current ledger view (`memberRoles`), so removed devices are refused. `proof` carries up to 512 signed ledger events (for example the invite contents). The receiver ingests them through the normal kernel pipeline first, so a newly admitted device can prove its membership to a replica that has not yet seen the admission.
   - Session keys: `HKDF-SHA256(X25519(eph, peerEph), salt = transcript, info = "ghostrelay/session/v1")`, one key per direction.
4. **Frames after AUTH** are sealed with XChaCha20-Poly1305. The nonce is derived from a per-direction sequence number and the AAD is the transcript. Corruption, tampering by a relay, replay and cross-session injection all fail authentication. A sliding window deduplicates sequence numbers, which tolerates duplication and reordering on datagram-like links.
5. **Sync protocol.**
   - `HEADS {frontier, missing}`: frontier is device → highest seq; missing lists event ids this replica's pending buffer waits for.
   - `EVENTS {batch, events}`, answered by `ACK {batch, frontier}` once the batch is committed.
   - `WANT {ids}` is answered with `EVENTS` from any replica that holds them. This is causal dependency recovery and multi-hop store-and-forward.
   - Senders keep at most `maxInFlight` unacknowledged batches (backpressure). They retry on timeout with exponential backoff and jitter, and close the session after `maxRetries`.
   - Replication cursors (last acknowledged frontier per peer) are persisted. A reconnect resumes from the frontier exchange, so only missing events are sent.
6. **Store-and-forward without weakening authorization.**
   - Relays (including the edge node) forward only events the kernel has accepted (verified and causally authorized). Events are signed, so a relay cannot forge or alter them.
   - Relays serve only authenticated members of the same workspace.
   - A relay needs only a read role (for example `viewer`).
7. **Bundles.**
   - File layout: `GRBUNDLE2\n` + header line `{v, kdf, nonce}` + XChaCha20-Poly1305 ciphertext. The AAD is the header line.
   - The plaintext is gzip of canonical JSON `{ws, anchors, from: {dev, actor}, frontier, events, sig}`, where `sig` is the creator device's signature over the body without `sig`.
   - Key source: a random 32-byte key code (`raw`) or a passphrase through scrypt (N = 2^15, r = 8, p = 1).
   - Import runs the full kernel pipeline and is idempotent.
   - Recipient X25519 sealing from the protocol doc §5 is deferred: browser device keys cannot do X25519.
8. **QR transfer.**
   - A bundle is split into frames `GRQ1|transfer|index|total|digest16|base64url-chunk`. A single code is used when the bundle fits, an animated sequence otherwise.
   - The receiver assembles frames in any order with duplicates and keeps the chunks it has, so transfers resume. It verifies the full SHA-256 against the digest, then the bundle AEAD and signature.
   - Codes are rendered with `qrcode` and decoded from camera frames or images with `jsqr`.
9. **Limits**, enforced before expensive work:
   - Frames: 256 KiB on WebRTC (SCTP message size), 1 MiB elsewhere. At most 256 events per batch and 256 ids per WANT.
   - Proof: at most 512 events.
   - Handshake: completes within 10 s. Idle sessions close after 120 s.
   - Bundles: at most 64 MiB of ciphertext and 256 MiB decompressed, at most 50x expansion, assembly within 10 min.
   - Memory: at most 8 MiB of in-flight bytes per session.
   - Malformed frames: 5 violations within 60 s close the session and quarantine the peer for 5 minutes.
10. **Edge node** (Node). It holds a kernel on an append-only JSON-lines file store (one checksummed line per commit, fsync, torn tail ignored), a software device key file and a WebSocket server. Exposed endpoints: `/status` (observability) and UDP beacons on LAN.

## Alternatives considered

- **Relying on TLS for authentication:** browsers cannot bind sessions to TLS, and WebRTC, QR and bundles have no TLS at all.
- **Automerge sync messages:** ADR 0005 already rejects them for ledger data.
- **Fountain codes for QR:** better on lossy optics, but cyclic frames with resume are simpler and verified end to end. Fountain codes may come later.
- **libp2p:** a large dependency surface, and it does not cover the optical or file paths.

## Consequences

- Trust in an invite is established on first use through manual pairing: whoever hands over the invite vouches for the workspace anchors. This is documented in the UI.
- WebRTC without STUN works only on the same machine or LAN. Over the internet it needs STUN or TURN, which is not configured (no internet dependency by default).
