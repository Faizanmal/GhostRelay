# 10 — Deployment Topology

## 1. Reference topology

```mermaid
flowchart TB
  subgraph SiteA["Site A (e.g. HQ / data center)"]
    HubA["Hub node A<br/>full node, always-on<br/>inference E2/E3 optional"]
    OpsA["Operator laptops<br/>full nodes"]
    GwA["Gateway node<br/>telemetry adapters"]
    HubA --- OpsA
    HubA --- GwA
  end
  subgraph SiteB["Site B (remote / field office)"]
    HubB["Hub node B<br/>full node"]
    Tab["Field tablets / phones<br/>light nodes (PWA)"]
    HubB --- Tab
  end
  subgraph Mobile["Mobile team (no site)"]
    Van["Vehicle laptop<br/>full node"]
    Ph["Phones<br/>light nodes"]
    Van --- Ph
  end
  Relay["Optional untrusted relay<br/>(ciphertext store-and-forward)"]
  Cloud["Cloud / internet<br/>(may be down)"]
  USB["Removable media<br/>bundles"]
  HubA <-. "WAN, TLS 1.3, intermittent" .-> HubB
  HubA <-. optional .-> Relay
  HubB <-. optional .-> Relay
  Van <-. "LAN or bundle when in range" .-> HubB
  HubA -. "outbound effects, approval-gated" .-> Cloud
  HubB === USB
  Van === USB
```

Key properties:

- Any subset of nodes is a functioning system. There is no required central server.
- Hubs are just full nodes with higher availability and often bigger hardware. They have no special authority.
- The relay never holds keys and can only see sealed bundles and metadata (sizes, timing, org id hash). It is optional and `UNIMPLEMENTED` until its phase.

## 2. Node packaging

| Artifact | Form | Phase |
| --- | --- | --- |
| `ghostd` + `ghost` CLI | Node.js 26 package, distributed as an npm workspace build and OCI image. Node SEA single-executable is a later, `EXPERIMENTAL` option | 1 |
| Command Center | Static bundle served by `ghostd` | 3 |
| Field PWA | Static bundle served by `ghostd` (LAN) with service worker. Installable | 3 |
| Dev/test rig | `docker compose` with N `ghostd` containers on user-defined networks, plus a fault-injecting proxy | 2 |
| Inference | Separate user-installed engine (llama.cpp or Ollama). GhostRelay supervises or connects to it | 4 |

## 3. Reference environments

| Environment | Purpose | Composition |
| --- | --- | --- |
| `dev` | Single-node development | One `ghostd` on loopback, SQLite in `.ghostrelay/` (gitignored) |
| `sim` | Deterministic simulation | In-process virtual nodes, virtual clock and network (no containers) |
| `rig` | Multi-process partition testing | 3 to 7 containers, network partitions via the RelayNet `FaultInjectingTransport` (portable) and Linux `tc/netem` (EXPERIMENTAL, Linux only) |
| `demo` | Hackathon demo on the demo device | 3 nodes: two laptops plus one phone (PWA), optionally one container hub |
| `ci` | Automated verification | Linux runner: unit, integration, property, sim, e2e (Playwright), security checks |

## 4. Network assumptions

- LAN: TCP and WebSocket over TLS 1.3 on a configurable port. mDNS discovery is a candidate (library unvalidated, Phase 2 spike S-06). Static peer lists are always supported.
- WAN: outbound WSS to a peer with a reachable address. NAT traversal is out of scope for v1 (documented limitation). The optional relay is the supported way across NAT.
- No dependency on public DNS, NTP, or certificate authorities for correctness. TLS certificates are self-issued per device (Ed25519), pinned by identity in the ledger. A browser PWA on LAN uses a locally issued certificate trusted by installing the org's local CA root on the device (documented per-platform procedure), or loopback / `localhost`-secure-context fallback where applicable. This is a known usability risk (see 12-limitations.md).

## 5. Storage sizing assumptions (to be measured)

| Item | Assumption |
| --- | --- |
| Event overhead | ~400 bytes header + signature + payload. Measured in Phase 1 |
| Ledger size | Linear in event count. Compaction only for projections, not events |
| Telemetry | Retention window default 7 days raw, then digests only |
| Blobs | Bounded by disk quota with LRU eviction of non-pinned blobs |

All numbers above are planning assumptions, not measurements. Measurements will be published in `docs/test-reports/`.

## 6. Backup and recovery

- Backup = copy of `events`, `doc_changes`, `blobs` tree, `telemetry` (optional), key material (separately, encrypted). `ghost backup` uses SQLite online backup API and verifies chain integrity of the copy.
- Recovery of a lost device: re-enroll a new device key (old key is revoked). The new node syncs from peers. No central backup is required if at least one other full node exists.
- Loss of **all** nodes for an org means loss of data. Documented. Recommend at least two full nodes at distinct sites plus periodic encrypted bundle exports.
- Loss of the **root key** means no new admins can be created after admin quorum is lost. Document root custody and recovery procedure (M-of-N admin re-delegation).

## 7. Upgrade and compatibility

- Wire protocol version in `HELLO`. Peers negotiate the highest common version, otherwise refuse with an actionable error.
- Event `schema` versions are per type. Upcasters (pure functions) lift old payloads to the current shape at read time. Events are never rewritten.
- Rolling upgrades: nodes must tolerate unknown event types from newer peers by storing them and marking projections `needs-upgrade` for that type (events remain verifiable because verification does not require understanding payloads).
