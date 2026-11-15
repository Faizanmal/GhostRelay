/**
 * Ghost Kernel: local-first signed event ledger with causal authorization and materialized projections.
 * Design: ADR 0021. Properties: docs/architecture/13-correctness-properties.md.
 *
 * Ingestion pipeline per event (stops at the first failure):
 *   integrity (schema, size, id hash, signature, payload digest) → workspace → duplicate →
 *   chain (equivocation, gap) → deps present → Lamport = 1 + max(parents) → payload schema + upcast →
 *   AuthCausal over closure(e) → accept → Suspicion → projections.
 * Every resulting state change is committed as one atomic batch.
 */
import {
  asText,
  b64uEncode,
  nobleStrictVerifier,
  sha256Hex,
  utf8,
  type CanonicalValue,
  type Signer,
  type Verifier,
} from "./codec";
import {
  ENVELOPE_VERSION,
  HeaderSchema,
  MAX_DEPS,
  compareLin,
  headerId,
  payloadDigest,
  checkStructure,
  signingMessage,
  type EventHeader,
  type IntegrityFailure,
  type Payload,
  type SignedEvent,
} from "./envelope";
import { AuthorityIndex, mergeClocks, type VectorClock } from "./authority";
import { defaultRegistry } from "./domain/events";
import { DEFAULT_PROJECTORS } from "./domain/projectors";
import { ProjectionEngine, type ProjectedEvent, type Projector, type Row } from "./projection";
import type { EventRegistry, Role } from "./registry";
import {
  batchIsEmpty,
  emptyBatch,
  type CommitBatch,
  type PendingRecord,
  type Persistence,
  type Reservation,
} from "./persistence/port";

export type KernelErrorCode =
  "ValidationError" | "AuthzError" | "IntegrityError" | "ConflictError" | "Internal";

export class KernelError extends Error {
  override readonly name = "KernelError";
  constructor(
    readonly code: KernelErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface KernelOptions {
  workspaceId: string;
  persistence: Persistence;
  /** Trust anchors: device id (base64url public key) -> principal id. */
  anchors: Readonly<Record<string, string>>;
  /** Local device identity; required for append. */
  signer?: Signer;
  actor?: string;
  registry?: EventRegistry;
  projectors?: readonly Projector[];
  /** Advisory wall clock (ms). Never used for ordering or validity. */
  clock?: () => number;
  snapshotEvery?: number;
  /** Number of most recent events whose signatures are re-verified on open, or "all". */
  verifyOnOpen?: number | "all";
  maxPending?: number;
  /** Signature verifier. Default: noble strict (deterministic across platforms). */
  verifier?: Verifier;
}

export type EventStatus = "VALID" | "SUSPECT";

export interface IngestOutcome {
  id: string;
  result: "accepted" | "duplicate" | "pending" | "quarantined";
  status?: EventStatus;
  reason?: string;
  detail?: string;
}

export interface AppendCommand {
  type: string;
  aggregate: { type: string; id: string };
  payload: Payload;
}

interface Accepted {
  event: SignedEvent;
  vc: VectorClock;
  status: EventStatus;
  projected: ProjectedEvent | null;
}

interface Work {
  batch: CommitBatch;
  added: ProjectedEvent[];
  removed: Set<string>;
  queue: { event: SignedEvent; origin: Origin }[];
}

type Origin = "local" | "remote" | "load";

export interface KernelStatus {
  events: number;
  valid: number;
  suspect: number;
  pending: number;
  quarantined: number;
  equivocatingDevices: string[];
  unsynced: number;
  unfinishedLocalWrites: number;
  projected: number;
  rewinds: number;
  projectionFailure: { projector: string; event: string; error: string } | null;
  recovery: { snapshotUsed: boolean; readModelsRewritten: boolean; reservationsCompleted: number };
}

export class Kernel {
  readonly workspaceId: string;
  private readonly persistence: Persistence;
  private readonly registry: EventRegistry;
  private readonly signer: Signer | undefined;
  private readonly actor: string | undefined;
  private readonly clock: () => number;
  private readonly verifyOnOpen: number | "all";
  private readonly maxPending: number;
  private readonly verifier: Verifier;
  private readonly anchors: Map<string, string>;
  private readonly engine: ProjectionEngine;

  private events = new Map<string, Accepted>();
  private bySlot = new Map<string, string>();
  private chainHead = new Map<string, { seq: number; id: string }>();
  private heads = new Set<string>();
  private pending = new Map<string, PendingRecord>();
  private waiting = new Map<string, Set<string>>();
  private quarantined = new Set<string>();
  private forks = new Map<string, number>();
  private authority: AuthorityIndex;
  private inProjection = new Set<string>();
  private reservations = new Map<string, Reservation>();
  private unsynced = new Set<string>();
  private persistedSnapshotPosition = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private recovery = { snapshotUsed: false, readModelsRewritten: false, reservationsCompleted: 0 };

  private constructor(options: KernelOptions) {
    this.workspaceId = options.workspaceId;
    this.persistence = options.persistence;
    this.registry = options.registry ?? defaultRegistry();
    this.signer = options.signer;
    this.actor = options.actor;
    this.clock = options.clock ?? (() => Date.now());
    this.verifyOnOpen = options.verifyOnOpen ?? 1000;
    this.maxPending = options.maxPending ?? 10_000;
    this.verifier = options.verifier ?? nobleStrictVerifier;
    this.anchors = new Map(Object.entries(options.anchors));
    this.authority = new AuthorityIndex(this.anchors);
    this.engine = new ProjectionEngine(
      options.projectors ?? DEFAULT_PROJECTORS,
      options.snapshotEvery ?? 500,
    );
  }

  static async open(options: KernelOptions): Promise<Kernel> {
    const kernel = new Kernel(options);
    await kernel.persistence.configure(kernel.engine.storeSpecs());
    await kernel.loadState();
    await kernel.recoverReservations();
    await kernel.retryReadyPending();
    return kernel;
  }

  /** Pending events whose dependencies became present before an interruption are retried on open. */
  private retryReadyPending(): Promise<void> {
    return this.exclusive(async () => {
      const ready = [...this.pending.values()].filter((p) =>
        p.missing.every((m) => this.events.has(m)),
      );
      if (!ready.length) return;
      const work = this.newWork();
      for (const p of ready) {
        this.pending.delete(p.id);
        for (const m of p.missing) this.waiting.get(m)?.delete(p.id);
        work.batch.pendingDelete.push(p.id);
        this.accept(p.event, "remote", work);
        this.drainQueue(work);
      }
      await this.finish(work);
    });
  }

  // ------------------------------------------------------------------ public API

  /** Ingest events from peers, bundles or files. Idempotent and order independent. */
  ingest(raw: readonly unknown[]): Promise<IngestOutcome[]> {
    return this.exclusive(async () => {
      // Signatures are checked up front (in parallel when the verifier is async), before any state changes.
      const checks = await Promise.all(raw.map((r) => this.precheck(r)));
      const work = this.newWork();
      const outcomes = raw.map((r, i) => this.ingestRaw(r, checks[i] ?? null, "remote", work));
      await this.finish(work);
      return outcomes;
    });
  }

  /** Integrity check result for one raw event; "known" when its id is already stored or pending. */
  private async precheck(raw: unknown): Promise<IntegrityFailure | "known" | null> {
    const claimed = (raw as { id?: unknown } | null)?.id;
    if (typeof claimed === "string" && (this.events.has(claimed) || this.pending.has(claimed)))
      return "known";
    const structure = checkStructure(raw);
    if ("problem" in structure) return structure;
    const ok = await this.verifier.verify(
      structure.publicKey,
      structure.message,
      structure.signature,
    );
    return ok ? null : { problem: "bad-sig", detail: "signature does not verify" };
  }

  /**
   * Optimistic local update: validate, authorize against the local causal view, sign, persist and project
   * immediately, without the network. Later remote events may reorder or contest it (visible as conflicts).
   */
  append(command: AppendCommand): Promise<SignedEvent> {
    return this.exclusive(async () => {
      const signer = this.signer;
      const actor = this.actor;
      if (!signer || !actor)
        throw new KernelError(
          "ValidationError",
          "kernel was opened without a local signer and actor",
        );
      if (this.reservations.size > 0) {
        throw new KernelError(
          "ConflictError",
          "an interrupted local write is not finished; it is completed on the next open",
        );
      }
      const def = this.registry.get(command.type);
      if (!def) throw new KernelError("ValidationError", `unknown event type ${command.type}`);
      const validated = this.registry.validate(
        command.type,
        command.aggregate.type,
        def.current,
        command.payload,
      );
      if (validated.kind !== "ok")
        throw new KernelError(
          "ValidationError",
          validated.kind === "invalid" ? validated.detail : "unknown type",
        );

      const dev = signer.deviceId;
      const head = this.chainHead.get(dev);
      const seq = (head?.seq ?? 0) + 1;
      const prev = head?.id ?? null;
      const candidates = [...this.heads].filter((id) => id !== prev).map((id) => this.mustGet(id));
      candidates.sort((a, b) => -compareLin(ref(a.event), ref(b.event)));
      const deps = candidates
        .slice(0, MAX_DEPS)
        .map((a) => a.event.id)
        .sort();
      const parents = [...(prev ? [this.mustGet(prev)] : []), ...deps.map((d) => this.mustGet(d))];
      const pastVc = mergeClocks(parents.map((p) => p.vc));
      const verdict = this.authority.authorize({
        pastVc,
        dev,
        actor,
        type: command.type,
        seq,
        payload: validated.payload,
        definition: def,
      });
      if (verdict.verdict === "INVALID") throw new KernelError("AuthzError", verdict.reason);

      const header: EventHeader = {
        v: ENVELOPE_VERSION,
        ws: this.workspaceId,
        dev,
        actor,
        seq,
        prev,
        deps,
        lamport: 1 + Math.max(0, ...parents.map((p) => p.event.header.lamport)),
        wall: Math.max(0, Math.trunc(this.clock())),
        agg: { type: command.aggregate.type, id: command.aggregate.id },
        type: command.type,
        schema: def.current,
        payloadDigest: payloadDigest(validated.payload),
      };
      const parsed = HeaderSchema.safeParse(header);
      if (!parsed.success)
        throw new KernelError(
          "ValidationError",
          parsed.error.issues.map((i) => i.message).join("; "),
        );
      const reservation: Reservation = {
        id: headerId(header),
        header,
        payload: validated.payload,
        reservedAt: header.wall,
      };
      // Key-use guard (P-SYS-2): the exact header is durable before anything is signed.
      await this.persistence.commit({ ...emptyBatch(), reservationPut: [reservation] });
      this.reservations.set(reservation.id, reservation);
      return this.completeReservation(reservation);
    });
  }

  /** Point read from the in-memory projection (includes optimistic local updates). */
  get(table: string, id: string): Row | undefined {
    return this.engine.row(table, id);
  }

  rows(table: string): Row[] {
    return this.engine.rows(table);
  }

  /** Indexed query against the persisted read models (IndexedDB). */
  query(table: string, index: string, value: string | number): Promise<Row[]> {
    return this.persistence.query(table, index, value);
  }

  /** H(proj): SHA-256 of the canonical serialization of every read model. */
  stateHash(): string {
    return this.engine.stateHash();
  }

  /** Accepted events in linearization order. */
  linearized(): SignedEvent[] {
    return [...this.events.values()].map((a) => a.event).sort((a, b) => compareLin(ref(a), ref(b)));
  }

  eventStatus(id: string): EventStatus | "pending" | "quarantined" | "unknown" {
    const a = this.events.get(id);
    if (a) return a.status;
    if (this.pending.has(id)) return "pending";
    if (this.quarantined.has(id)) return "quarantined";
    return "unknown";
  }

  /** Highest accepted seq per device: the anti-entropy summary exchanged with peers. */
  frontier(): Record<string, number> {
    return Object.fromEntries([...this.chainHead].map(([dev, h]) => [dev, h.seq]));
  }

  /** Accepted events a peer with the given frontier is missing, in linearization order. */
  missingFor(peer: Readonly<Record<string, number>>): SignedEvent[] {
    return this.linearized().filter((e) => (peer[e.header.dev] ?? 0) < e.header.seq);
  }

  /** Accepted events by id (unknown ids are skipped). Used to answer WANT requests (store-and-forward). */
  getEvents(ids: readonly string[]): SignedEvent[] {
    const out: SignedEvent[] = [];
    for (const id of ids) {
      const a = this.events.get(id);
      if (a) out.push(a.event);
    }
    return out.sort((x, y) => compareLin(ref(x), ref(y)));
  }

  /** Ids that pending events are waiting for (causal dependency recovery asks peers for these). */
  missingDependencies(limit = 256): string[] {
    const out = new Set<string>();
    for (const p of this.pending.values()) {
      for (const m of p.missing) if (!this.events.has(m)) out.add(m);
      if (out.size >= limit) break;
    }
    return [...out].sort().slice(0, limit);
  }

  /** Roles of a device acting as an actor in the current local view (empty: not a member, or removed). */
  memberRoles(dev: string, actor: string): ReadonlySet<Role> {
    return this.rolesAt(this.headIds(), dev, actor) ?? new Set();
  }

  /** Current DAG heads (ids), e.g. as `authDeps` for document change envelopes. */
  headIds(): string[] {
    return [...this.heads].sort();
  }

  /** Roles of a device acting as an actor at the causal cut closure(ids). Null if some id is unknown. */
  rolesAt(ids: readonly string[], dev: string, actor: string): ReadonlySet<Role> | null {
    const accepted = ids.map((id) => this.events.get(id));
    const clocks: VectorClock[] = [];
    for (const a of accepted) {
      if (!a) return null;
      clocks.push(a.vc);
    }
    return this.authority.rolesAt(mergeClocks(clocks), dev, actor);
  }

  unsyncedEvents(): SignedEvent[] {
    return [...this.unsynced]
      .map((id) => this.mustGet(id).event)
      .sort((a, b) => compareLin(ref(a), ref(b)));
  }

  /** Record that peers acknowledged these local events (optimistic updates become shared). */
  markSynced(ids: readonly string[]): Promise<void> {
    return this.exclusive(async () => {
      const known = ids.filter((id) => this.unsynced.has(id));
      if (!known.length) return;
      await this.persistence.commit({ ...emptyBatch(), unsyncedDelete: known });
      for (const id of known) this.unsynced.delete(id);
      for (const listener of this.listeners) listener(); // the unsynced count is visible state
    });
  }

  /** Full projection rebuild from the empty state; rewrites every read model. Returns H(proj). */
  rebuild(): Promise<string> {
    return this.exclusive(async () => {
      this.engine.rebuild();
      this.engine.drain();
      const batch = { ...emptyBatch(), rows: this.engine.allRows(), meta: this.cursorMeta() };
      await this.persistence.commit(batch);
      return this.engine.stateHash();
    });
  }

  status(): KernelStatus {
    let valid = 0;
    let suspect = 0;
    for (const a of this.events.values())
      if (a.status === "VALID") valid++;
      else suspect++;
    return {
      events: this.events.size,
      valid,
      suspect,
      pending: this.pending.size,
      quarantined: this.quarantined.size,
      equivocatingDevices: [...this.forks.keys()].sort(),
      unsynced: this.unsynced.size,
      unfinishedLocalWrites: this.reservations.size,
      projected: this.engine.size,
      rewinds: this.engine.rewinds,
      projectionFailure: this.engine.failure,
      recovery: { ...this.recovery },
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): Promise<void> {
    return this.exclusive(() => this.persistence.close());
  }

  // ------------------------------------------------------------------ ingestion

  private newWork(): Work {
    return { batch: emptyBatch(), added: [], removed: new Set(), queue: [] };
  }

  private ingestRaw(
    raw: unknown,
    problem: IntegrityFailure | "known" | null,
    origin: Origin,
    work: Work,
  ): IngestOutcome {
    const claimed = (raw as { id?: unknown } | null)?.id;
    // Fast path for redelivery (P-IDEM-1): a stored event was verified when it was accepted. A copy with the
    // same id but different bytes is ignored; it cannot replace the stored event. Re-checked here because an
    // earlier event in this batch may have stored the id.
    if (
      problem === "known" ||
      (typeof claimed === "string" && (this.events.has(claimed) || this.pending.has(claimed)))
    ) {
      const id = String(claimed);
      return {
        id,
        result: "duplicate",
        ...(this.events.has(id) ? { status: this.mustGet(id).status } : {}),
      };
    }
    const event = raw as SignedEvent;
    if (problem) {
      // Unauthenticated failure: key by the raw bytes, never by the claimed id, so a tampered copy cannot
      // block the genuine event that carries that id.
      return this.quarantine(
        work,
        `raw:${sha256Hex(utf8(safeStringify(raw)))}`,
        problem.problem,
        problem.detail,
        raw,
      );
    }
    if (event.header.ws !== this.workspaceId) {
      return this.quarantine(
        work,
        event.id,
        "foreign-workspace",
        `event belongs to workspace ${event.header.ws}`,
        raw,
      );
    }
    if (this.quarantined.has(event.id))
      return { id: event.id, result: "duplicate", reason: "already quarantined" };
    const first = this.accept(event, origin, work);
    this.drainQueue(work);
    return first;
  }

  private drainQueue(work: Work): void {
    for (let item = work.queue.shift(); item; item = work.queue.shift())
      this.accept(item.event, item.origin, work);
  }

  private accept(event: SignedEvent, origin: Origin, work: Work): IngestOutcome {
    const h = event.header;
    const slot = `${h.dev}#${String(h.seq)}`;
    const occupant = this.bySlot.get(slot);
    if (occupant && occupant !== event.id) return this.equivocation(work, event, occupant);
    const prev = h.prev ? this.events.get(h.prev) : undefined;
    if (h.prev && !prev) return this.pend(work, event, "chain-gap", [h.prev]);
    if (prev && (prev.event.header.dev !== h.dev || prev.event.header.seq !== h.seq - 1)) {
      return this.quarantine(
        work,
        event.id,
        "bad-chain",
        "prev is not this device's previous event",
        event,
      );
    }
    const missing = h.deps.filter((d) => !this.events.has(d));
    if (missing.length) return this.pend(work, event, "missing-dep", missing);
    const parents = [...(prev ? [prev] : []), ...h.deps.map((d) => this.mustGet(d))];
    const expected = 1 + Math.max(0, ...parents.map((p) => p.event.header.lamport));
    if (h.lamport !== expected) {
      return this.quarantine(
        work,
        event.id,
        "bad-lamport",
        `lamport ${String(h.lamport)} != 1 + max(parents) = ${String(expected)}`,
        event,
      );
    }
    const pastVc = mergeClocks(parents.map((p) => p.vc));
    if ((pastVc[h.dev] ?? 0) >= h.seq) {
      return this.quarantine(
        work,
        event.id,
        "bad-chain",
        "deps contain a later event of the same device",
        event,
      );
    }
    const validated = this.registry.validate(h.type, h.agg.type, h.schema, event.payload);
    if (validated.kind === "invalid")
      return this.quarantine(work, event.id, "schema", validated.detail, event);
    if (h.agg.type === "workspace" && h.agg.id !== this.workspaceId) {
      return this.quarantine(
        work,
        event.id,
        "schema",
        "workspace events must target the workspace aggregate",
        event,
      );
    }
    const definition = validated.kind === "ok" ? validated.definition : undefined;
    const payload = validated.kind === "ok" ? validated.payload : event.payload;
    const verdict = this.authority.authorize({
      pastVc,
      dev: h.dev,
      actor: h.actor,
      type: h.type,
      seq: h.seq,
      payload,
      definition,
    });
    if (verdict.verdict === "INVALID")
      return this.quarantine(work, event.id, "unauthorized", verdict.reason, event);

    const vc = mergeClocks([pastVc], { dev: h.dev, seq: h.seq });
    const status: EventStatus = this.authority.isSuspect(h.dev, h.seq, this.forks.get(h.dev))
      ? "SUSPECT"
      : "VALID";
    const projected: ProjectedEvent | null =
      validated.kind === "ok" ? { id: event.id, header: h, payload, vc } : null;
    this.events.set(event.id, { event, vc, status, projected });
    this.bySlot.set(slot, event.id);
    const head = this.chainHead.get(h.dev);
    if (!head || head.seq < h.seq) this.chainHead.set(h.dev, { seq: h.seq, id: event.id });
    if (h.prev) this.heads.delete(h.prev);
    for (const d of h.deps) this.heads.delete(d);
    this.heads.add(event.id);
    if (origin !== "load") work.batch.events.push(event);
    if (origin === "local") work.batch.unsyncedPut.push(event.id);
    if (status === "VALID" && projected) work.added.push(projected);

    if (h.type === "workspace.device.admitted") {
      this.authority.addAdmission({
        id: event.id,
        dev: h.dev,
        seq: h.seq,
        device: asText(payload["device"]),
        actor: asText(payload["actor"]),
        roles: payload["roles"] as Role[],
      });
    } else if (h.type === "workspace.device.removed") {
      const device = asText(payload["device"]);
      this.authority.addRemoval({ id: event.id, dev: h.dev, seq: h.seq, device, vc });
      this.recheckSuspicion(device, work);
    }
    this.release(event.id, origin, work);
    return { id: event.id, result: "accepted", status };
  }

  /** Re-evaluate suspicion of every accepted event of `device` (monotone: VALID may become SUSPECT). */
  private recheckSuspicion(device: string, work: Work): void {
    const head = this.chainHead.get(device);
    if (!head) return;
    for (let seq = 1; seq <= head.seq; seq++) {
      const id = this.bySlot.get(`${device}#${String(seq)}`);
      const a = id ? this.events.get(id) : undefined;
      if (!a || a.status === "SUSPECT") continue;
      if (this.authority.isSuspect(device, seq, this.forks.get(device))) {
        a.status = "SUSPECT";
        work.removed.add(a.event.id);
      }
    }
  }

  private release(id: string, origin: Origin, work: Work): void {
    const waiters = this.waiting.get(id);
    if (!waiters) return;
    this.waiting.delete(id);
    for (const pid of [...waiters].sort()) {
      const record = this.pending.get(pid);
      if (!record) continue;
      const stillMissing = record.missing.filter((m) => !this.events.has(m));
      if (stillMissing.length) continue; // still registered under its other missing ids
      this.pending.delete(pid);
      if (origin !== "load") work.batch.pendingDelete.push(pid);
      work.queue.push({ event: record.event, origin: origin === "load" ? "load" : "remote" });
    }
  }

  private pend(
    work: Work,
    event: SignedEvent,
    reason: PendingRecord["reason"],
    missing: string[],
  ): IngestOutcome {
    if (this.pending.size >= this.maxPending) {
      return this.quarantine(
        work,
        event.id,
        "pending-overflow",
        `more than ${String(this.maxPending)} pending events`,
        event,
      );
    }
    const record: PendingRecord = {
      id: event.id,
      event,
      reason,
      missing: [...missing].sort(),
      firstSeen: Math.trunc(this.clock()),
    };
    this.pending.set(event.id, record);
    for (const m of record.missing) {
      const set = this.waiting.get(m) ?? new Set<string>();
      set.add(event.id);
      this.waiting.set(m, set);
    }
    work.batch.pendingPut.push(record);
    return { id: event.id, result: "pending", reason };
  }

  private quarantine(
    work: Work,
    key: string,
    reason: string,
    detail: string,
    raw: unknown,
  ): IngestOutcome {
    if (!this.quarantined.has(key)) {
      this.quarantined.add(key);
      work.batch.quarantinePut.push({
        key,
        reason,
        detail,
        raw: safeStringify(raw).slice(0, 131_072),
        firstSeen: Math.trunc(this.clock()),
      });
    }
    return { id: key, result: "quarantined", reason, detail };
  }

  /** P-TAMP-3: keep the first stored event, quarantine the other, mark the device's events from `seq` SUSPECT. */
  private equivocation(work: Work, event: SignedEvent, kept: string): IngestOutcome {
    const { dev, seq } = event.header;
    const previous = this.forks.get(dev);
    if (previous === undefined || seq < previous) this.forks.set(dev, seq);
    const pair = [kept, event.id].sort();
    work.batch.equivocationPut.push({
      key: `${dev}#${String(seq)}#${pair.join("#")}`,
      dev,
      seq,
      kept,
      rejected: event.id,
      detectedAt: Math.trunc(this.clock()),
    });
    this.recheckSuspicion(dev, work);
    return this.quarantine(
      work,
      event.id,
      "equivocation",
      `device signed two events at seq ${String(seq)}`,
      event,
    );
  }

  /** Apply projection changes and commit everything atomically. On failure, reload from storage. */
  private async finish(work: Work): Promise<void> {
    const added = work.added.filter((p) => this.events.get(p.id)?.status === "VALID");
    const removed = new Set([...work.removed].filter((id) => this.inProjection.has(id)));
    this.engine.update(added, removed);
    for (const p of added) this.inProjection.add(p.id);
    for (const id of removed) this.inProjection.delete(id);
    work.batch.rows = this.engine.drain();
    // An event can be buffered and released inside one batch: persist only the final pending state.
    const latest = new Map(work.batch.pendingPut.map((p) => [p.id, p]));
    work.batch.pendingPut = [...latest.values()].filter((p) => this.pending.get(p.id) === p);
    work.batch.pendingDelete = [...new Set(work.batch.pendingDelete)].filter(
      (id) => !this.pending.has(id),
    );
    // Serialize a snapshot only when a new one exists (every `snapshotEvery` events), not on every commit.
    if (this.engine.latestSnapshotPosition() !== this.persistedSnapshotPosition) {
      const snap = this.engine.latestSnapshot();
      if (snap) work.batch.snapshot = { name: "latest", ...snap };
    }
    if (batchIsEmpty(work.batch)) return;
    work.batch.meta = { ...work.batch.meta, ...this.cursorMeta() };
    try {
      await this.persistence.commit(work.batch);
    } catch (error) {
      await this.loadState(); // memory must never run ahead of storage
      throw error;
    }
    if (work.batch.snapshot) this.persistedSnapshotPosition = work.batch.snapshot.position;
    for (const id of work.batch.reservationDelete) this.reservations.delete(id);
    for (const id of work.batch.unsyncedPut) this.unsynced.add(id);
    for (const listener of this.listeners) listener();
  }

  private cursorMeta(): Record<string, CanonicalValue> {
    const c = this.engine.cursor();
    return {
      readModels: { position: c.position, digest: c.digest, projectors: this.engine.signature() },
    };
  }

  // ------------------------------------------------------------------ recovery

  private async completeReservation(reservation: Reservation): Promise<SignedEvent> {
    const signer = this.signer;
    if (signer?.deviceId !== reservation.header.dev) {
      throw new KernelError(
        "ConflictError",
        "the device key for an unfinished local write is not available",
      );
    }
    // Same header -> same id; Ed25519 (RFC 8032) is deterministic, so re-signing after a crash is safe.
    const sig = b64uEncode(await signer.sign(signingMessage(reservation.id)));
    const event: SignedEvent = {
      id: reservation.id,
      header: reservation.header,
      sig,
      payload: reservation.payload,
    };
    const work = this.newWork();
    let outcome: IngestOutcome;
    if (this.events.has(event.id)) outcome = { id: event.id, result: "duplicate" };
    else {
      outcome = this.accept(event, "local", work);
      this.drainQueue(work);
    }
    if (outcome.result !== "accepted" && outcome.result !== "duplicate") {
      throw new KernelError(
        "Internal",
        `local event was not accepted: ${outcome.reason ?? outcome.result}`,
      );
    }
    work.batch.reservationDelete.push(reservation.id);
    await this.finish(work);
    return event;
  }

  private async recoverReservations(): Promise<void> {
    for (const reservation of [...this.reservations.values()].sort(
      (a, b) => a.header.seq - b.header.seq,
    )) {
      if (this.signer?.deviceId !== reservation.header.dev) continue; // stays blocked until the key is available
      await this.exclusive(() => this.completeReservation(reservation));
      this.recovery.reservationsCompleted++;
    }
  }

  private async loadState(): Promise<void> {
    const data = await this.persistence.load();
    this.events = new Map();
    this.bySlot = new Map();
    this.chainHead = new Map();
    this.heads = new Set();
    this.pending = new Map();
    this.waiting = new Map();
    this.quarantined = new Set(data.quarantine.map((q) => q.key));
    this.forks = new Map();
    for (const eq of data.equivocations) {
      const f = this.forks.get(eq.dev);
      if (f === undefined || eq.seq < f) this.forks.set(eq.dev, eq.seq);
    }
    this.authority = new AuthorityIndex(this.anchors);
    this.reservations = new Map(data.reservations.map((r) => [r.id, r]));
    this.unsynced = new Set(data.unsynced);

    // Integrity on open (ghost-kernel R2): re-verify the newest K events and every chain head.
    const sorted = [...data.events].sort((a, b) => compareLin(ref(a), ref(b)));
    const lastOfDevice = new Map<string, string>();
    for (const e of sorted) lastOfDevice.set(e.header.dev, e.id);
    const heads = new Set(lastOfDevice.values());
    const start = this.verifyOnOpen === "all" ? 0 : Math.max(0, sorted.length - this.verifyOnOpen);
    const toVerify = sorted.filter((e, i) => i >= start || heads.has(e.id));
    const problems = await Promise.all(
      toVerify.map(async (e) => {
        const s = checkStructure(e);
        if ("problem" in s) return s;
        return (await this.verifier.verify(s.publicKey, s.message, s.signature))
          ? null
          : { problem: "bad-sig", detail: "signature does not verify" };
      }),
    );
    problems.forEach((problem, i) => {
      if (problem)
        throw new KernelError(
          "IntegrityError",
          `stored event ${toVerify[i]?.id ?? "?"} failed verification: ${problem.problem} (${problem.detail})`,
        );
    });

    const work = this.newWork();
    for (const e of sorted) {
      const outcome = this.accept(e, "load", work);
      this.drainQueue(work);
      if (outcome.result !== "accepted") {
        throw new KernelError(
          "IntegrityError",
          `stored event ${e.id} is no longer acceptable: ${outcome.reason ?? outcome.result}`,
        );
      }
    }
    for (const p of data.pending) {
      if (this.events.has(p.id)) continue; // already stored: a stale buffer entry, never re-applied
      this.pending.set(p.id, p);
      for (const m of p.missing) {
        const set = this.waiting.get(m) ?? new Set<string>();
        set.add(p.id);
        this.waiting.set(m, set);
      }
    }

    // Projections: snapshot (if its prefix digest still matches and projectors are unchanged) + refold.
    const lin: ProjectedEvent[] = [];
    for (const e of sorted) {
      const a = this.mustGet(e.id);
      if (a.status === "VALID" && a.projected) lin.push(a.projected);
    }
    this.inProjection = new Set(lin.map((p) => p.id));
    const meta = data.meta["readModels"] as
      { position?: number; digest?: string; projectors?: string } | undefined;
    const sameProjectors = meta?.projectors === this.engine.signature();
    this.recovery.snapshotUsed = this.engine.load(lin, sameProjectors ? data.snapshot : null);
    this.persistedSnapshotPosition = sameProjectors ? (data.snapshot?.position ?? 0) : 0;
    const cursor = this.engine.cursor();
    const consistent =
      sameProjectors && meta.position === cursor.position && meta.digest === cursor.digest;
    this.recovery.readModelsRewritten = false;
    if (!consistent && (lin.length > 0 || meta)) {
      // Read models drifted (projection migration, or storage edited outside the kernel): rewrite them.
      await this.persistence.commit({
        ...emptyBatch(),
        rows: this.engine.allRows(),
        meta: this.cursorMeta(),
      });
      this.recovery.readModelsRewritten = true;
    }
  }

  // ------------------------------------------------------------------ helpers

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private mustGet(id: string): Accepted {
    const a = this.events.get(id);
    if (!a) throw new KernelError("Internal", `event ${id} is not accepted`);
    return a;
  }
}

function ref(e: SignedEvent): { id: string; lamport: number; dev: string } {
  return { id: e.id, lamport: e.header.lamport, dev: e.header.dev };
}

function safeStringify(value: unknown): string {
  try {
    // JSON.stringify returns undefined for undefined/functions despite its declared type.
    const json: unknown = JSON.stringify(value);
    return typeof json === "string" ? json : String(value);
  } catch {
    return String(value);
  }
}
