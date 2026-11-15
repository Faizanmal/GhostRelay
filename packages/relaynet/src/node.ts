/**
 * SyncNode: one replica's RelayNet endpoint. Owns sessions, replication cursors, peer quarantine,
 * membership proofs and the observability model used by the dashboard.
 */
import {
  asText,
  type Kernel,
  type Row,
  type SignedEvent,
  type Signer,
} from "@ghostrelay/kernel/core";
import type { BlobSync } from "./blobs";
import type { Frontier } from "./frames";
import { limits as makeLimits, type Limits } from "./limits";
import { Session, type SessionHost } from "./session";
import type { Link, TransportInfo } from "./transport";

export interface PeerRecord {
  dev: string;
  actor: string;
  /** Last frontier the peer acknowledged (replication cursor). */
  frontier: Frontier;
  lastSeen: number;
  transport: string;
}

export interface CursorStore {
  load(): Promise<Record<string, PeerRecord>>;
  save(record: PeerRecord): Promise<void>;
}

export class MemoryCursorStore implements CursorStore {
  private data: Record<string, PeerRecord> = {};
  load(): Promise<Record<string, PeerRecord>> {
    return Promise.resolve(structuredClone(this.data));
  }
  save(record: PeerRecord): Promise<void> {
    this.data[record.dev] = structuredClone(record);
    return Promise.resolve();
  }
}

/** Browser cursor store (small JSON document per workspace). */
export class LocalStorageCursorStore implements CursorStore {
  constructor(private readonly key: string) {}
  load(): Promise<Record<string, PeerRecord>> {
    try {
      return Promise.resolve(
        JSON.parse(localStorage.getItem(this.key) ?? "{}") as Record<string, PeerRecord>,
      );
    } catch {
      return Promise.resolve({});
    }
  }
  async save(record: PeerRecord): Promise<void> {
    const all = await this.load();
    all[record.dev] = record;
    localStorage.setItem(this.key, JSON.stringify(all));
  }
}

export interface Transfer {
  id: string;
  kind: "bundle" | "qr";
  direction: "export" | "import";
  state: "running" | "done" | "failed";
  done: number;
  total: number;
  detail: string;
  startedAt: number;
}

export interface Conflict {
  table: string;
  id: string;
  kind: string;
  detail: string;
}

export interface SessionView {
  id: string;
  transport: TransportInfo;
  role: "I" | "R";
  state: string;
  closeReason: string | null;
  peer: { dev: string; actor: string; roles: string[] } | null;
  startedAt: number;
  lastActivity: number;
  queued: number;
  inFlight: number;
  stats: Session["stats"];
  lastError: string | null;
}

export interface SyncStatus {
  self: {
    dev: string;
    actor: string;
    frontier: Frontier;
    events: number;
    pending: number;
    quarantined: number;
    unsynced: number;
    suspect: number;
    persistError: string | null;
  };
  sessions: SessionView[];
  peers: (PeerRecord & { behind: number; connected: boolean; quarantinedUntil: number | null })[];
  transfers: Transfer[];
  conflicts: Conflict[];
  quarantinedPeers: { dev: string; until: number; reason: string }[];
}

export interface SyncNodeOptions {
  kernel: Kernel;
  signer: Signer;
  actor: string;
  workspaceId: string;
  cursors?: CursorStore;
  limits?: Partial<Limits>;
  now?: () => number;
  random?: () => number;
  /** Deferred evidence-file sync; omit to sync events only. */
  blobs?: BlobSync;
}

export class SyncNode implements SessionHost {
  readonly blobs: BlobSync | undefined;
  readonly kernel: Kernel;
  readonly workspaceId: string;
  readonly deviceId: string;
  readonly actor: string;
  readonly limits: Limits;
  private readonly signer: Signer;
  private readonly cursors: CursorStore;
  private peers: Record<string, PeerRecord> = {};
  private readonly active = new Set<Session>();
  private readonly closed: Session[] = [];
  private readonly quarantine = new Map<string, { until: number; reason: string }>();
  private readonly transfers = new Map<string, Transfer>();
  private readonly listeners = new Set<() => void>();
  private readonly nowFn: () => number;
  private readonly randomFn: () => number;
  private unsubscribe: () => void;
  private notifyQueued = false;
  private persistError: string | null = null;

  private constructor(options: SyncNodeOptions) {
    this.kernel = options.kernel;
    this.workspaceId = options.workspaceId;
    this.signer = options.signer;
    this.deviceId = options.signer.deviceId;
    this.actor = options.actor;
    this.limits = makeLimits(options.limits);
    this.cursors = options.cursors ?? new MemoryCursorStore();
    this.nowFn = options.now ?? (() => Date.now());
    this.randomFn = options.random ?? Math.random;
    this.blobs = options.blobs;
    this.unsubscribe = this.kernel.subscribe(() => {
      for (const s of this.active) s.localChanged();
      this.notify();
    });
  }

  static async create(options: SyncNodeOptions): Promise<SyncNode> {
    const node = new SyncNode(options);
    node.peers = await node.cursors.load();
    return node;
  }

  /** Run a session over a link. `role` "I" for the side that dialed. */
  attach(link: Link, role: "I" | "R", transport: TransportInfo): Session {
    const session = new Session(this, link, role, transport);
    this.active.add(session);
    this.notify();
    return session;
  }

  sessions(): Session[] {
    return [...this.active];
  }

  close(): void {
    for (const s of this.active) s.close("node closing");
    this.unsubscribe();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  reportTransfer(t: Transfer): void {
    this.transfers.set(t.id, t);
    this.notify();
  }

  // ------------------------------------------------------------------ SessionHost

  sign(message: Uint8Array): Promise<Uint8Array> {
    return this.signer.sign(message);
  }

  now(): number {
    return this.nowFn();
  }

  random(): number {
    return this.randomFn();
  }

  /** Causal closure of this device's admission event, so peers that have not seen it can verify membership. */
  proofEvents(): SignedEvent[] {
    const all = this.kernel.linearized();
    const admission = all.find(
      (e) => e.header.type === "workspace.device.admitted" && e.payload["device"] === this.deviceId,
    );
    if (!admission) return [];
    const byId = new Map(all.map((e) => [e.id, e]));
    const out = new Map<string, SignedEvent>();
    const stack = [admission.id];
    while (stack.length && out.size <= this.limits.maxProofEvents) {
      const id = stack.pop() ?? "";
      const e = byId.get(id);
      if (!e || out.has(id)) continue;
      out.set(id, e);
      if (e.header.prev) stack.push(e.header.prev);
      stack.push(...e.header.deps);
    }
    if (out.size > this.limits.maxProofEvents) return []; // too large: peers must already know us
    return this.kernel.getEvents([...out.keys()]);
  }

  isQuarantined(dev: string): boolean {
    const q = this.quarantine.get(dev);
    return q !== undefined && q.until > this.nowFn();
  }

  quarantinePeer(dev: string, reason: string): void {
    this.quarantine.set(dev, { until: this.nowFn() + this.limits.peerQuarantineMs, reason });
    this.notify();
  }

  cursorFor(dev: string): Frontier | undefined {
    return this.peers[dev]?.frontier;
  }

  updateCursor(dev: string, actor: string, frontier: Frontier, transport: TransportInfo): void {
    const record: PeerRecord = {
      dev,
      actor,
      frontier,
      lastSeen: this.nowFn(),
      transport: transport.kind,
    };
    this.peers[dev] = record;
    void this.cursors.save(record);
  }

  /**
   * Local events covered by a peer's frontier are no longer local-only (frontiers are contiguous per device:
   * the kernel only accepts an event after its chain predecessor). The claim comes from an authenticated
   * member; a false claim can only hide the "not yet shared" marker, never data.
   */
  peerHolds(frontier: Frontier): void {
    if (this.kernel.status().unsynced === 0) return;
    const ids = this.kernel
      .unsyncedEvents()
      .filter((e) => (frontier[e.header.dev] ?? 0) >= e.header.seq)
      .map((e) => e.id);
    if (ids.length) {
      this.kernel.markSynced(ids).then(
        () => {
          this.notify();
        },
        (error: unknown) => {
          this.persistError = `could not record shared events: ${(error as Error).message}`;
          this.notify();
        },
      );
    }
  }

  sessionChanged(session: Session): void {
    if (session.state === "closed" && this.active.delete(session)) {
      this.closed.unshift(session);
      this.closed.splice(20);
    }
    if (session.peer) {
      const existing = this.peers[session.peer.dev];
      this.peers[session.peer.dev] = {
        dev: session.peer.dev,
        actor: session.peer.actor,
        frontier: existing?.frontier ?? session.peerFrontier,
        lastSeen: this.nowFn(),
        transport: session.transport.kind,
      };
    }
    this.notify();
  }

  private notify(): void {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    queueMicrotask(() => {
      this.notifyQueued = false;
      for (const l of this.listeners) l();
    });
  }

  // ------------------------------------------------------------------ observability

  status(): SyncStatus {
    const k = this.kernel.status();
    const connected = new Set(
      [...this.active].map((s) => s.peer?.dev).filter((d): d is string => !!d),
    );
    const view = (s: Session): SessionView => ({
      id: s.id,
      transport: s.transport,
      role: s.role,
      state: s.state,
      closeReason: s.closeReason,
      peer: s.peer ? { dev: s.peer.dev, actor: s.peer.actor, roles: s.peer.roles } : null,
      startedAt: s.startedAt,
      lastActivity: s.lastActivity,
      queued: s.queued(),
      inFlight: s.inFlightEvents(),
      stats: { ...s.stats },
      lastError: s.lastError,
    });
    return {
      self: {
        dev: this.deviceId,
        actor: this.actor,
        frontier: this.kernel.frontier(),
        events: k.events,
        pending: k.pending,
        quarantined: k.quarantined,
        unsynced: k.unsynced,
        suspect: k.suspect,
        persistError: this.persistError,
      },
      sessions: [...[...this.active].map(view), ...this.closed.slice(0, 5).map(view)],
      peers: Object.values(this.peers)
        .map((p) => ({
          ...p,
          behind: this.kernel.missingFor(p.frontier).length,
          connected: connected.has(p.dev),
          quarantinedUntil: this.isQuarantined(p.dev)
            ? (this.quarantine.get(p.dev)?.until ?? null)
            : null,
        }))
        .sort((a, b) => b.lastSeen - a.lastSeen),
      transfers: [...this.transfers.values()]
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, 20),
      conflicts: conflicts(this.kernel),
      quarantinedPeers: [...this.quarantine]
        .filter(([, q]) => q.until > this.nowFn())
        .map(([dev, q]) => ({ dev, ...q })),
    };
  }
}

/** Open conflicts in the read models: concurrent decisions kept by the no-LWW policy, disputes, rejected transitions. */
export function conflicts(kernel: Kernel): Conflict[] {
  const out: Conflict[] = [];
  const flag = (table: string, row: Row, field: string, kind: string, detail: string) => {
    if (row[field] === true) out.push({ table, id: row.id, kind, detail });
  };
  for (const row of kernel.rows("rm_assets")) {
    flag(
      "rm_assets",
      row,
      "statusConflict",
      "asset status",
      `concurrent status decisions; treated as ${asText(row["status"])}`,
    );
    flag("rm_assets", row, "nameConflict", "asset name", "concurrent renames");
  }
  for (const row of kernel.rows("rm_tasks")) {
    flag("rm_tasks", row, "assignmentConflict", "task assignment", "concurrent assignments");
    flag(
      "rm_tasks",
      row,
      "statusConflict",
      "task status",
      "a concurrent status change was rejected",
    );
  }
  for (const row of kernel.rows("rm_incidents"))
    flag(
      "rm_incidents",
      row,
      "severityConflict",
      "incident severity",
      `concurrent severities; treated as ${asText(row["severity"])}`,
    );
  for (const row of kernel.rows("rm_inspections"))
    if (row["state"] === "disputed")
      out.push({
        table: "rm_inspections",
        id: row.id,
        kind: "inspection result",
        detail: "concurrent different results; close-out blocked",
      });
  return out;
}
