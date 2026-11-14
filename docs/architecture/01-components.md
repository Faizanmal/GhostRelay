# 01 — Component Architecture

## 1. Repository layout (target)

```text
apps/
  node/            ghostd: full node daemon (Fastify API, module host)
  cli/             ghost CLI (enroll, ledger verify, export, lab)
  command-center/  React + Vite operational UI
  field-pwa/       FieldOps light node (PWA)
packages/
  core-types/      branded IDs, Zod schemas, error taxonomy, capability labels
  crypto/          thin typed wrappers over @noble/*; canonicalization (JCS)
  trustvault/      identity, event format, chains, verification, authz engine, evidence packs
  expr/            shared pure, bounded expression evaluator (FlowEngine, TwinForge)
  ui/              shared design system (Command Center, FieldOps PWA)
  kernel/          lifecycle, ports, projector runtime, outbox, module host
  relaynet/        transports, handshake, sync, reconciliation, bundles
  fieldops/ twinforge/ flowengine/ mind/ knowledge/ timemachine/ blackout/
  edge/            inference supervisor and model registry
  sdk/             public extension API (Ghost SDK)
  sim/             deterministic multi-node simulator (dev/test only)
docs/ .kiro/
```

## 2. Kernel component view

```mermaid
flowchart TB
  subgraph Kernel["@ghostrelay/kernel"]
    LC["Lifecycle manager<br/>(state machine)"]
    MH["Module host<br/>(register, capability grant)"]
    CB["Command bus<br/>(validate → authorize → append)"]
    EB["Event bus<br/>(post-commit fan-out)"]
    PR["Projector runtime<br/>(deterministic fold, rewind, checkpoints)"]
    OB["Effect outbox + executor pool"]
    SCH["Scheduler<br/>(HLC-aware timers)"]
    SVC["Service registry<br/>(brokered cross-module calls)"]
  end
  subgraph Ports["Ports (interfaces)"]
    ST["Storage"]
    CK["Clock"]
    TR["Transport"]
    INF["Inference"]
    EX["EffectExecutor"]
    KS["KeyStore"]
  end
  CB --> TV["TrustVault API"]
  CB --> ST
  EB --> PR
  PR --> ST
  OB --> EX
  SCH --> CK
  LC --> MH
  MH --> SVC
  TR -.-> RN["RelayNet"]
  INF -.-> Edge["Edge Runtime"]
  KS -.-> TV
```

## 3. TrustVault component view

```mermaid
flowchart LR
  subgraph TrustVault
    EF["Event factory<br/>(build header, HLC, deps, sign)"]
    EV["Event verifier<br/>(sig, hash, chain, schema)"]
    CH["Chain manager<br/>(per-device heads, fork detection)"]
    LIN["Linearizer<br/>(deterministic topological order)"]
    AZ["Authz engine<br/>(causal-past evaluation)"]
    ID["Identity registry<br/>(principals, devices, roles, leases)"]
    EVI["Evidence builder<br/>(checkpoints, Merkle proofs, packs)"]
    ENV["Doc-change envelope signer / verifier"]
    CRY["Crypto wrappers (@noble)"]
  end
  EF --> CRY
  EV --> CRY
  EV --> CH
  EV --> AZ
  AZ --> ID
  LIN --> CH
  EVI --> LIN
  ENV --> CRY
  ENV --> AZ
```

## 4. RelayNet component view

```mermaid
flowchart TB
  subgraph RelayNet
    DISC["Discovery<br/>(mDNS candidate, static peers, bundles)"]
    HS["Handshake and peer authentication"]
    SESS["Session manager<br/>(framing, flow control, backoff)"]
    LS["Ledger sync<br/>(heads, ranges, pending buffer)"]
    DS["Doc sync<br/>(Automerge sync + envelope sidecar)"]
    BS["Blob sync (want-list, chunking)"]
    BUN["Bundle import/export<br/>(sealed files, USB / mail)"]
    FI["FaultInjectingTransport<br/>(Blackout Labs hook)"]
  end
  subgraph Transports
    WS["WebSocket over TLS 1.3"]
    LAN["LAN TCP (TLS)"]
    FILE["File / removable media"]
    MEM["In-memory (sim)"]
  end
  DISC --> HS --> SESS
  SESS --> LS
  SESS --> DS
  SESS --> BS
  BUN --> LS
  SESS --> FI --> WS
  FI --> LAN
  FI --> MEM
  BUN --> FILE
```

## 5. Domain module responsibilities

| Module | Owns (ledger event prefixes) | Provides | Consumes (ports/services) |
| --- | --- | --- | --- |
| FieldOps | `task.*`, `incident.*`, `checklist.*`, `report.*` | Tasks, checklists, incident log, offline forms, photo evidence | CommandBus, Docs service, Blob service |
| TwinForge | `twin.*` | Twin definitions, graph, impact analysis, rule engine, state projection | Telemetry ingest, Docs service |
| FlowEngine | `workflow.*` | Definition registry, executor, designer model | CommandBus, EffectExecutor registry, Agents service, Approval service |
| GhostMind | `agent.*`, `approval.requested` (proposal side) | Agent runtime, tool registry, orchestration | Inference port, TwinForge query, Knowledge query, TimeMachine query |
| Knowledge Hub | `kb.*` | Ingestion, chunking, FTS + vector retrieval with citations | Docs service, Blob service, Inference (embeddings) |
| TimeMachine | `replay.*` (session records) | Replay, point-in-time projection, what-if forks | Linearizer, Projector runtime (read-only fork) |
| Blackout Labs | `lab.*` | Experiment definitions, fault injection, assertions, reports | RelayNet FI hook, Clock port, Edge fault hook |
| Command Center | none (read-mostly UI) | Fleet, sync, audit, health views | Local API |
| Edge Runtime | `edge.*` (model manifests, node capability) | Inference supervisor, model registry | Blob service |
| Ghost SDK | `ext.*` | Typed plug-in API, manifest and permissions | Module host |
| TrustVault | `org.*`, `identity.*`, `evidence.*`, `checkpoint.*`, `doc.*` (registry) | See section 3 | Crypto |

## 6. Key interfaces (TypeScript, strict)

```ts
// packages/core-types
type Brand<T, B extends string> = T & { readonly __brand: B };
type EventId = Brand<Uint8Array, "EventId">;       // 32 bytes, SHA-256
type DeviceId = Brand<Uint8Array, "DeviceId">;     // 32 bytes, Ed25519 public key
type PrincipalId = Brand<string, "PrincipalId">;
type CapabilityStatus = "REAL" | "SIMULATED" | "EXPERIMENTAL" | "UNIMPLEMENTED";

interface Clock { nowWallMs(): number; monotonicMs(): number; }          // injectable, simulated in tests
interface Storage { tx<T>(fn: (t: StorageTx) => T): T; }                   // sync API (better-sqlite3) behind port
interface Transport { open(peer: PeerAddr): Promise<Duplex>; listen(h: (d: Duplex) => void): Promise<Closer>; }
interface Inference { chat(req: ChatRequest): AsyncIterable<ChatChunk>; embed(req: EmbedRequest): Promise<EmbedResult>; health(): Promise<InferenceHealth>; }
interface EffectExecutor<I, O> { readonly kind: string; readonly risk: 0 | 1 | 2 | 3; readonly idempotent: boolean; execute(key: EffectKey, input: I, ctx: EffectCtx): Promise<O>; }

// packages/trustvault
interface LedgerEventHeader {
  v: 1; org: string; dev: string /* hex pubkey */; seq: number; prev: string | null;
  deps: string[]; type: string; schema: number; actor: string;
  hlc: { wall: number; ctr: number }; payloadHash: string; subject?: string;
  attest?: { dev: string; sig: string };   // human-device attestation, required for T2+ (03 §7). Signs (type, payloadHash, subject, nonce, expiresAt), not the event id
}
interface LedgerEvent { id: string; header: LedgerEventHeader; sig: string; payload?: Uint8Array }
```

## 7. Cross-cutting rules

- All inputs at API, transport, plug-in and inference boundaries pass Zod schemas. Types are inferred from schemas (single source).
- Errors are a closed taxonomy (`ValidationError`, `AuthzError`, `IntegrityError`, `ConflictError`, `DependencyUnavailable`, `PolicyDenied`, `Internal`). No swallowed errors.
- No module reads another module's tables. Cross-module reads go through kernel services or ledger events.
- Time and randomness come only from injected `Clock` and `Rng` ports (required for deterministic simulation).
