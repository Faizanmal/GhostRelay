/**
 * One authenticated sync session over any Link (ADR 0022 §3-6).
 *
 * Incoming frames are processed strictly one at a time. Before AUTH completes, any malformed or unexpected
 * frame closes the session. Afterwards, violations are counted and the peer is quarantined past the limit.
 */
import type { Kernel, SignedEvent } from "@ghostrelay/kernel/core";
import { b64uEncode, type CanonicalValue } from "@ghostrelay/kernel/core";
import {
  deriveKeys,
  ephemeral,
  open,
  randomBytes,
  ReplayWindow,
  seal,
  signTranscript,
  transcriptHash,
  verifyTranscript,
  type SessionKeys,
} from "./crypto";
import {
  AuthSchema,
  CAPABILITIES,
  ErrorSchema,
  FrameError,
  HelloSchema,
  InnerSchema,
  PROTOCOL_VERSION,
  SealedSchema,
  encodeFrame,
  parseFrame,
  type ErrorCodes,
  type Frontier,
  type Hello,
  type Inner,
} from "./frames";
import type { Limits } from "./limits";
import type { Link, TransportInfo } from "./transport";

export type SessionState = "handshaking" | "syncing" | "in-sync" | "closed";
type ErrorCode = (typeof ErrorCodes)[number];

/** What a session needs from its node. */
export interface SessionHost {
  readonly kernel: Kernel;
  readonly workspaceId: string;
  readonly deviceId: string;
  readonly actor: string;
  readonly limits: Limits;
  sign(message: Uint8Array): Promise<Uint8Array>;
  proofEvents(): SignedEvent[];
  isQuarantined(dev: string): boolean;
  quarantinePeer(dev: string, reason: string): void;
  cursorFor(dev: string): Frontier | undefined;
  updateCursor(dev: string, actor: string, frontier: Frontier, transport: TransportInfo): void;
  sessionChanged(session: Session): void;
  now(): number;
  random(): number;
}

export interface SessionStats {
  framesIn: number;
  framesOut: number;
  bytesIn: number;
  bytesOut: number;
  eventsSent: number;
  eventsReceived: number;
  eventsAccepted: number;
  batchesRetried: number;
  duplicatesDropped: number;
  violations: number;
  wantsSent: number;
  refusedByPeer: number;
}

interface InFlight {
  batch: number;
  events: SignedEvent[];
  bytes: number;
  attempts: number;
  timer: ReturnType<typeof setTimeout> | null;
  reply: boolean;
}

let sessionCounter = 0;

export class Session {
  readonly id = `s${String(++sessionCounter)}`;
  state: SessionState = "handshaking";
  closeReason: string | null = null;
  peer: { dev: string; actor: string; roles: string[]; caps: string[] } | null = null;
  peerFrontier: Frontier = {};
  readonly startedAt: number;
  lastActivity: number;
  readonly stats: SessionStats = {
    framesIn: 0,
    framesOut: 0,
    bytesIn: 0,
    bytesOut: 0,
    eventsSent: 0,
    eventsReceived: 0,
    eventsAccepted: 0,
    batchesRetried: 0,
    duplicatesDropped: 0,
    violations: 0,
    wantsSent: 0,
    refusedByPeer: 0,
  };
  lastError: string | null = null;

  private readonly eph = ephemeral();
  private myHello: Hello | null = null;
  private peerHello: Hello | null = null;
  private transcript: Uint8Array | null = null;
  private keys: SessionKeys | null = null;
  private authSent = false;
  private sendSeq = 0;
  private readonly replay: ReplayWindow;
  private queue: Promise<void> = Promise.resolve();
  private queuedBytes = 0;
  private violationTimes: number[] = [];
  private readonly inFlight = new Map<number, InFlight>();
  private nextBatch = 0;
  private readonly seenBatches = new Map<number, Frontier>();
  private readonly wantQueue: string[] = [];
  private readonly wantedRecently = new Map<string, number>();
  private readonly sendCounts = new Map<string, number>();
  private peerMaxFrame = 0;
  private peerMaxBatch = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private headsTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly host: SessionHost,
    private readonly link: Link,
    readonly role: "I" | "R",
    readonly transport: TransportInfo,
  ) {
    this.startedAt = host.now();
    this.lastActivity = this.startedAt;
    this.replay = new ReplayWindow(host.limits.replayWindow);
    link.onMessage = (bytes) => {
      this.enqueue(bytes);
    };
    link.onClose = (reason) => {
      this.finish(`link closed: ${reason}`, false);
    };
    this.timers.push(
      setTimeout(() => {
        if (this.state === "handshaking") this.fail("timeout", "handshake timed out");
      }, host.limits.handshakeTimeoutMs),
    );
    if (role === "I") this.sendHello();
  }

  /** Events this peer still lacks according to its last known frontier (queued for sending). */
  queued(): number {
    if (!this.peer) return 0;
    return this.host.kernel.missingFor(this.peerFrontier).length;
  }

  inFlightEvents(): number {
    let n = 0;
    for (const f of this.inFlight.values()) n += f.events.length;
    return n;
  }

  close(reason = "closed by user"): void {
    if (this.state === "closed") return;
    if (this.keys) this.sendInner({ t: "BYE", reason: reason.slice(0, 200) });
    this.finish(reason, true);
  }

  /** Called by the node when the local ledger changed. */
  localChanged(): void {
    if (this.state === "closed" || !this.peer) return;
    if (this.host.kernel.memberRoles(this.peer.dev, this.peer.actor).size === 0) {
      this.fail("not-member", "peer is no longer a member of this workspace");
      return;
    }
    if (this.headsTimer) return;
    this.headsTimer = setTimeout(() => {
      this.headsTimer = null;
      this.sendHeads();
      this.pump();
    }, 25);
  }

  // ------------------------------------------------------------------ incoming

  private enqueue(bytes: Uint8Array): void {
    if (this.state === "closed") return;
    this.stats.framesIn++;
    this.stats.bytesIn += bytes.length;
    this.lastActivity = this.host.now();
    if (this.queuedBytes + bytes.length > this.host.limits.maxInFlightBytes * 2) {
      this.violation("rate-limited", "peer ignores backpressure");
      return;
    }
    this.queuedBytes += bytes.length;
    this.queue = this.queue
      .then(() => this.handle(bytes))
      .catch((error: unknown) => {
        this.lastError = error instanceof Error ? error.message : String(error);
        if (this.state === "handshaking") this.fail("invalid-frame", this.lastError);
        else this.violation("invalid-frame", this.lastError);
      })
      .finally(() => {
        this.queuedBytes -= bytes.length;
      });
  }

  private async handle(bytes: Uint8Array): Promise<void> {
    if (this.state === "closed") return;
    let frame: { t: string } & Record<string, unknown>;
    try {
      frame = parseFrame(bytes, this.host.limits.maxFrameBytes);
    } catch (error) {
      const e = error as FrameError;
      if (this.state === "handshaking") this.fail(e.code, e.message);
      else this.violation(e.code, e.message);
      return;
    }
    if (frame.t === "ERROR") {
      const parsed = ErrorSchema.safeParse(frame);
      this.finish(
        `peer error: ${parsed.success ? `${parsed.data.code} ${parsed.data.detail ?? ""}` : "malformed"}`,
        false,
      );
      return;
    }
    if (this.state === "handshaking") {
      await this.handshake(frame);
      return;
    }
    if (frame.t !== "S") {
      this.violation("invalid-frame", `unexpected clear frame ${frame.t.slice(0, 20)}`);
      return;
    }
    const sealed = SealedSchema.safeParse(frame);
    const keys = this.keys;
    const transcript = this.transcript;
    if (!sealed.success || !keys || !transcript) {
      this.violation("invalid-frame", "malformed sealed frame");
      return;
    }
    const plain = open(keys.receive, sealed.data.n, transcript, sealed.data.c);
    if (!plain) {
      this.violation("invalid-frame", "sealed frame failed authentication (corrupt or forged)");
      return;
    }
    if (!this.replay.accept(sealed.data.n)) {
      this.stats.duplicatesDropped++;
      return;
    }
    const inner = InnerSchema.safeParse(parseFrame(plain, this.host.limits.maxFrameBytes * 2));
    if (!inner.success) {
      this.violation(
        "invalid-frame",
        `inner frame: ${inner.error.issues[0]?.message ?? "invalid"}`,
      );
      return;
    }
    await this.onInner(inner.data);
  }

  private async handshake(frame: { t: string } & Record<string, unknown>): Promise<void> {
    if (frame.t === "HELLO" && !this.peerHello) {
      const hello = HelloSchema.safeParse(frame);
      if (!hello.success) {
        this.fail("invalid-frame", "malformed HELLO");
        return;
      }
      const h = hello.data;
      if (!h.v.includes(PROTOCOL_VERSION)) {
        this.fail(
          "unsupported-version",
          `peer speaks ${h.v.join(",")}; this node speaks ${String(PROTOCOL_VERSION)}`,
        );
        return;
      }
      if (h.ws !== this.host.workspaceId) {
        this.fail("wrong-workspace", "different workspace");
        return;
      }
      if (h.dev === this.host.deviceId) {
        this.fail("auth-failed", "connected to itself");
        return;
      }
      if (this.host.isQuarantined(h.dev)) {
        this.fail("quarantined", "peer is quarantined after repeated violations");
        return;
      }
      if (h.proof?.length) {
        if (h.proof.length > this.host.limits.maxProofEvents) {
          this.fail("too-large", "proof too large");
          return;
        }
        // Membership proof: signed ledger events through the normal kernel pipeline (they cannot be forged).
        await this.host.kernel.ingest(h.proof);
      }
      this.peerHello = h;
      this.peerMaxFrame = Math.min(h.limits.maxFrameBytes, this.host.limits.maxFrameBytes);
      this.peerMaxBatch = Math.min(h.limits.maxBatchEvents, this.host.limits.maxBatchEvents);
      if (this.role === "R") this.sendHello();
      await this.sendAuth();
      return;
    }
    if (frame.t === "AUTH" && this.peerHello && this.transcript) {
      const auth = AuthSchema.safeParse(frame);
      if (!auth.success) {
        this.fail("invalid-frame", "malformed AUTH");
        return;
      }
      const peerRole = this.role === "I" ? "R" : "I";
      if (!verifyTranscript(this.peerHello.dev, this.transcript, peerRole, auth.data.sig)) {
        this.fail("auth-failed", "handshake signature invalid");
        return;
      }
      const roles = this.host.kernel.memberRoles(this.peerHello.dev, this.peerHello.actor);
      if (roles.size === 0) {
        this.fail("not-member", "device is not a member of this workspace in the local ledger");
        return;
      }
      this.keys = deriveKeys(this.eph.secret, this.peerHello.eph, this.transcript, this.role);
      this.peer = {
        dev: this.peerHello.dev,
        actor: this.peerHello.actor,
        roles: [...roles].sort(),
        caps: this.peerHello.caps,
      };
      this.peerFrontier = { ...(this.host.cursorFor(this.peer.dev) ?? {}) };
      this.state = "syncing";
      this.pingTimer = setInterval(
        () => {
          this.tick();
        },
        Math.min(this.host.limits.pingIntervalMs, this.host.limits.idleTimeoutMs / 2),
      );
      this.sendHeads();
      this.host.sessionChanged(this);
      return;
    }
    this.fail("invalid-frame", `unexpected ${frame.t.slice(0, 20)} during handshake`);
  }

  private async onInner(frame: Inner): Promise<void> {
    const kernel = this.host.kernel;
    switch (frame.t) {
      case "HEADS":
        this.mergePeerFrontier(frame.frontier);
        for (const id of frame.missing) if (!this.wantQueue.includes(id)) this.wantQueue.push(id);
        this.pump();
        break;
      case "EVENTS": {
        if (frame.events.length > this.host.limits.maxBatchEvents) {
          this.violation("too-large", "batch exceeds maxBatchEvents");
          return;
        }
        const seen = this.seenBatches.get(frame.batch);
        if (seen) {
          // Redelivery (our ACK was lost): acknowledge again without re-ingesting.
          this.stats.duplicatesDropped++;
          this.sendInner({
            t: "ACK",
            batch: frame.batch,
            frontier: kernel.frontier(),
            accepted: 0,
            rejected: 0,
          });
          return;
        }
        const outcomes = await kernel.ingest(frame.events);
        const accepted = outcomes.filter((o) => o.result === "accepted").length;
        const rejected = outcomes.filter((o) => o.result === "quarantined").length;
        this.stats.eventsReceived += frame.events.length;
        this.stats.eventsAccepted += accepted;
        const front = kernel.frontier();
        this.seenBatches.set(frame.batch, front);
        if (this.seenBatches.size > 1024)
          this.seenBatches.delete(this.seenBatches.keys().next().value ?? 0);
        this.sendInner({ t: "ACK", batch: frame.batch, frontier: front, accepted, rejected });
        this.requestMissing();
        break;
      }
      case "ACK": {
        const f = this.inFlight.get(frame.batch);
        if (f) {
          if (f.timer) clearTimeout(f.timer);
          this.inFlight.delete(frame.batch);
        }
        this.mergePeerFrontier(frame.frontier);
        if (this.peer)
          this.host.updateCursor(this.peer.dev, this.peer.actor, this.peerFrontier, this.transport);
        this.pump();
        break;
      }
      case "WANT":
        for (const id of frame.ids) if (!this.wantQueue.includes(id)) this.wantQueue.push(id);
        if (this.wantQueue.length > this.host.limits.maxWantIds * 4)
          this.wantQueue.splice(0, this.wantQueue.length - this.host.limits.maxWantIds * 4);
        this.pump();
        break;
      case "PING":
        this.sendInner({ t: "PONG", ts: frame.ts });
        break;
      case "PONG":
        break;
      case "BYE":
        this.finish(`peer said bye: ${frame.reason}`, true);
        break;
      case "ERROR":
        this.finish(`peer error: ${frame.code}`, true);
        break;
    }
    this.updateState();
  }

  // ------------------------------------------------------------------ outgoing

  private sendHello(): void {
    const proof = this.host.proofEvents();
    this.myHello = {
      t: "HELLO",
      v: [PROTOCOL_VERSION],
      ws: this.host.workspaceId,
      dev: this.host.deviceId,
      actor: this.host.actor,
      eph: this.eph.publicKey,
      nonce: b64uEncode(randomBytes(16)),
      caps: [...CAPABILITIES],
      limits: {
        maxFrameBytes: this.host.limits.maxFrameBytes,
        maxBatchEvents: this.host.limits.maxBatchEvents,
      },
      wall: Math.trunc(this.host.now()),
      ...(proof.length ? { proof: proof.slice(0, this.host.limits.maxProofEvents) } : {}),
    };
    this.raw(encodeFrame(this.myHello));
  }

  private async sendAuth(): Promise<void> {
    if (this.authSent || !this.myHello || !this.peerHello) return;
    const [hi, hr] =
      this.role === "I" ? [this.myHello, this.peerHello] : [this.peerHello, this.myHello];
    this.transcript = transcriptHash(
      hi as unknown as CanonicalValue,
      hr as unknown as CanonicalValue,
    );
    this.authSent = true;
    const sig = await signTranscript(
      { deviceId: this.host.deviceId, sign: (m) => this.host.sign(m) },
      this.transcript,
      this.role,
    );
    this.raw(encodeFrame({ t: "AUTH", sig }));
  }

  private sendHeads(): void {
    this.sendInner({
      t: "HEADS",
      frontier: this.host.kernel.frontier(),
      missing: this.host.kernel.missingDependencies(256),
    });
  }

  private requestMissing(): void {
    const now = this.host.now();
    const ids = this.host.kernel
      .missingDependencies(this.host.limits.maxWantIds)
      .filter((id) => (this.wantedRecently.get(id) ?? 0) < now - this.host.limits.ackTimeoutMs);
    if (!ids.length) return;
    for (const id of ids) this.wantedRecently.set(id, now);
    this.stats.wantsSent++;
    this.sendInner({ t: "WANT", ids });
  }

  /** Fill the send window (backpressure: maxInFlight batches and maxInFlightBytes). */
  private pump(): void {
    if (this.state === "closed" || !this.keys || !this.peer) return;
    const limits = this.host.limits;
    const inFlightIds = new Set<string>();
    let inFlightBytes = 0;
    for (const f of this.inFlight.values()) {
      inFlightBytes += f.bytes;
      for (const e of f.events) inFlightIds.add(e.id);
    }
    while (
      this.inFlight.size < limits.maxInFlight &&
      inFlightBytes < limits.maxInFlightBytes &&
      this.link.bufferedAmount() < limits.maxInFlightBytes
    ) {
      let reply = false;
      let candidates: SignedEvent[] = [];
      if (this.wantQueue.length) {
        const ids = this.wantQueue.splice(0, limits.maxWantIds);
        candidates = this.host.kernel.getEvents(ids).filter((e) => !inFlightIds.has(e.id));
        reply = true;
      }
      if (!candidates.length) {
        candidates = this.host.kernel
          .missingFor(this.peerFrontier)
          .filter((e) => !inFlightIds.has(e.id) && (this.sendCounts.get(e.id) ?? 0) < 3);
        reply = false;
      }
      if (!candidates.length) break;
      const budget = Math.floor(this.peerMaxFrame * 0.7) - 512; // sealed frames grow by base64url (4/3)
      const events: SignedEvent[] = [];
      let bytes = 0;
      for (const e of candidates) {
        const size = JSON.stringify(e).length + 1;
        if (size > budget) {
          this.stats.refusedByPeer++;
          this.sendCounts.set(e.id, 99); // cannot travel over this transport's frame limit
          continue;
        }
        if (events.length >= this.peerMaxBatch || bytes + size > budget) break;
        events.push(e);
        bytes += size;
      }
      if (!events.length) break;
      for (const e of events) {
        inFlightIds.add(e.id);
        const count = (this.sendCounts.get(e.id) ?? 0) + 1;
        this.sendCounts.set(e.id, count);
        if (count === 3) this.stats.refusedByPeer++;
      }
      const f: InFlight = {
        batch: this.nextBatch++,
        events,
        bytes,
        attempts: 0,
        timer: null,
        reply,
      };
      this.inFlight.set(f.batch, f);
      inFlightBytes += bytes;
      this.transmit(f);
    }
    this.updateState();
  }

  private transmit(f: InFlight): void {
    this.sendInner({ t: "EVENTS", batch: f.batch, events: f.events, reply: f.reply });
    this.stats.eventsSent += f.events.length;
    const delay =
      this.host.limits.ackTimeoutMs * 2 ** f.attempts * (0.75 + this.host.random() * 0.5);
    f.timer = setTimeout(() => {
      if (this.state === "closed" || !this.inFlight.has(f.batch)) return;
      f.attempts++;
      if (f.attempts > this.host.limits.maxRetries) {
        this.fail(
          "timeout",
          `batch ${String(f.batch)} not acknowledged after ${String(this.host.limits.maxRetries)} retries`,
        );
        return;
      }
      this.stats.batchesRetried++;
      this.transmit(f);
    }, delay);
  }

  private sendInner(frame: Inner): void {
    const keys = this.keys;
    const transcript = this.transcript;
    if (!keys || !transcript || this.state === "closed") return;
    const seq = this.sendSeq++;
    const c = seal(keys.send, seq, transcript, encodeFrame(frame));
    this.raw(encodeFrame({ t: "S", n: seq, c }));
  }

  private raw(bytes: Uint8Array): void {
    if (this.state === "closed") return;
    this.stats.framesOut++;
    this.stats.bytesOut += bytes.length;
    try {
      this.link.send(bytes);
    } catch (error) {
      this.finish(`send failed: ${(error as Error).message}`, false);
    }
  }

  // ------------------------------------------------------------------ state

  private mergePeerFrontier(f: Frontier): void {
    const merged: Frontier = { ...this.peerFrontier };
    for (const [dev, seq] of Object.entries(f)) if ((merged[dev] ?? 0) < seq) merged[dev] = seq;
    this.peerFrontier = merged;
  }

  private updateState(): void {
    if (this.state === "closed" || !this.peer) return;
    const mine = this.host.kernel.frontier();
    const peerBehind = this.host.kernel
      .missingFor(this.peerFrontier)
      .some((e) => (this.sendCounts.get(e.id) ?? 0) < 3);
    const meBehind = Object.entries(this.peerFrontier).some(([dev, seq]) => (mine[dev] ?? 0) < seq);
    const next: SessionState =
      this.inFlight.size === 0 && !peerBehind && !meBehind ? "in-sync" : "syncing";
    if (next !== this.state) {
      this.state = next;
    }
    this.host.sessionChanged(this);
  }

  private tick(): void {
    const now = this.host.now();
    if (now - this.lastActivity > this.host.limits.idleTimeoutMs) {
      this.fail("timeout", "idle timeout");
      return;
    }
    this.sendInner({ t: "PING", ts: Math.trunc(now) });
    for (const [id, t] of this.wantedRecently) if (t < now - 60_000) this.wantedRecently.delete(id);
  }

  private violation(code: ErrorCode, detail: string): void {
    this.stats.violations++;
    this.lastError = `${code}: ${detail}`;
    const now = this.host.now();
    this.violationTimes = this.violationTimes.filter(
      (t) => t > now - this.host.limits.violationWindowMs,
    );
    this.violationTimes.push(now);
    if (this.violationTimes.length >= this.host.limits.violationsBeforeClose) {
      if (this.peer)
        this.host.quarantinePeer(
          this.peer.dev,
          `${String(this.violationTimes.length)} violations: ${detail}`,
        );
      this.fail("rate-limited", "too many invalid frames");
      return;
    }
    this.host.sessionChanged(this);
  }

  private fail(code: ErrorCode, detail: string): void {
    if (this.state === "closed") return;
    this.lastError = `${code}: ${detail}`;
    try {
      this.link.send(encodeFrame({ t: "ERROR", code }));
    } catch {
      // link already gone
    }
    this.finish(`${code}: ${detail}`, true);
  }

  private finish(reason: string, closeLink: boolean): void {
    if (this.state === "closed") return;
    this.state = "closed";
    this.closeReason = reason;
    for (const t of this.timers) clearTimeout(t);
    for (const f of this.inFlight.values()) if (f.timer) clearTimeout(f.timer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.headsTimer) clearTimeout(this.headsTimer);
    // The link's close handler stays installed (finish() is idempotent) so reconnectors still see the close.
    if (closeLink) this.link.close(reason);
    this.host.sessionChanged(this);
  }
}

export { FrameError };
