/**
 * Collaborative text documents on Automerge (ADR 0005, ADR 0021 §9).
 *
 * Only free-text content lives here (incident notes, task descriptions, inspection notes). Statuses,
 * assignments, results and severity are ledger facts and never stored in a document.
 *
 * Every change travels in a signed envelope and is applied only after (P-AUTHZ-5):
 *   1. the signature verifies over "ghostrelay/docchange/v1\0" || canonical({actor, authDeps, changeHash, dev, docId, v}),
 *   2. the change bytes hash to `changeHash` and their Automerge actor is derived from `dev`,
 *   3. the device is a member allowed to edit at the causal cut closure(authDeps) of the ledger.
 * Envelopes whose authDeps are not yet in the ledger wait as pending (missing authority).
 */
import * as Automerge from "@automerge/automerge";
import {
  b64uDecode,
  b64uEncode,
  canonicalBytes,
  concatBytes,
  sha256Hex,
  toHex,
  sha256Bytes,
  utf8,
  verifyEd25519,
  type Signer,
} from "./codec";
import type { Kernel } from "./kernel";
import type { Role } from "./registry";
import { emptyBatch, type DocChangeRecord, type Persistence } from "./persistence/port";

export const TAG_DOC_CHANGE = utf8("ghostrelay/docchange/v1\0");
export const DOC_EDITOR_ROLES: readonly Role[] = ["owner", "admin", "operator", "field"];
const DOC_ID =
  /^(task|incident|inspection|asset):[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}:(notes|description)$/;
const MAX_CHANGE_BYTES = 256 * 1024;

export interface DocChangeEnvelope {
  v: 1;
  docId: string;
  change: string;
  changeHash: string;
  dev: string;
  actor: string;
  authDeps: string[];
  sig: string;
}

interface TextDoc {
  text: string;
}

export interface DocOutcome {
  key: string;
  result: "applied" | "duplicate" | "pending" | "rejected";
  reason?: string;
}

/** Automerge actor id for a device: first 16 bytes of SHA-256(device id). Binds change bytes to the signer. */
export function automergeActor(dev: string): string {
  return toHex(sha256Bytes(utf8(`ghostrelay/am-actor/v1\0${dev}`))).slice(0, 32);
}

const BASE_ACTOR = "00".repeat(16);

function rawText(item: unknown): string {
  const json: unknown = JSON.stringify(item);
  return typeof json === "string" ? json : "";
}

/**
 * Deterministic base document shared by every replica (fixed actor, fixed time). Without it, two devices
 * creating the `text` field concurrently would produce two conflicting text objects and lose edits.
 */
function baseDoc(): Automerge.Doc<TextDoc> {
  return Automerge.change(Automerge.init<TextDoc>({ actor: BASE_ACTOR }), { time: 0 }, (d) => {
    d.text = "";
  });
}

function envelopeMessage(e: Omit<DocChangeEnvelope, "change" | "sig">): Uint8Array {
  return concatBytes(
    TAG_DOC_CHANGE,
    canonicalBytes({
      v: e.v,
      docId: e.docId,
      changeHash: e.changeHash,
      dev: e.dev,
      actor: e.actor,
      authDeps: e.authDeps,
    }),
  );
}

export class DocumentService {
  private docs = new Map<string, Automerge.Doc<TextDoc>>();
  private applied = new Set<string>();
  private pending = new Map<string, DocChangeEnvelope>();
  rejected = 0;

  private constructor(
    private readonly kernel: Kernel,
    private readonly persistence: Persistence,
    private readonly signer: Signer | undefined,
    private readonly actor: string | undefined,
  ) {}

  /** Persistence must be the one the kernel was opened with (doc_changes is a kernel-owned store). */
  static async open(
    kernel: Kernel,
    persistence: Persistence,
    options: { signer?: Signer; actor?: string } = {},
  ): Promise<DocumentService> {
    const service = new DocumentService(kernel, persistence, options.signer, options.actor);
    const stored = (await persistence.load()).docChanges;
    // Re-verify everything stored: documents are rebuilt from verified changes only.
    service.process(stored.map((r) => r.envelope as unknown as DocChangeEnvelope));
    return service;
  }

  text(docId: string): string {
    return this.docs.get(docId)?.text ?? "";
  }

  heads(docId: string): string[] {
    const doc = this.docs.get(docId);
    return doc ? Automerge.getHeads(doc) : [];
  }

  pendingCount(): number {
    return this.pending.size;
  }

  /** Local edit: replace the text (Automerge computes a minimal splice), sign, persist, apply. */
  async edit(docId: string, text: string): Promise<DocChangeEnvelope> {
    const { signer, actor } = this;
    if (!signer || !actor) throw new Error("document service opened without a local signer");
    if (!DOC_ID.test(docId)) throw new Error(`invalid document id ${docId}`);
    const authDeps = this.kernel.headIds();
    const roles = this.kernel.rolesAt(authDeps, signer.deviceId, actor);
    if (!roles || !DOC_EDITOR_ROLES.some((r) => roles.has(r)))
      throw new Error("not allowed to edit documents in this workspace");
    const current = Automerge.clone(this.docs.get(docId) ?? baseDoc(), {
      actor: automergeActor(signer.deviceId),
    });
    const next = Automerge.change(current, (d) => {
      Automerge.updateText(d, ["text"], text);
    });
    const change = Automerge.getLastLocalChange(next);
    if (!change) throw new Error("no change produced");
    const changeHash = Automerge.decodeChange(change).hash;
    const unsigned = { v: 1 as const, docId, changeHash, dev: signer.deviceId, actor, authDeps };
    const envelope: DocChangeEnvelope = {
      ...unsigned,
      change: b64uEncode(change),
      sig: b64uEncode(await signer.sign(envelopeMessage(unsigned))),
    };
    const outcomes = await this.receive([envelope]);
    if (outcomes[0]?.result !== "applied")
      throw new Error(`local change not applied: ${outcomes[0]?.reason ?? "?"}`);
    return envelope;
  }

  /** Remote envelopes (any order, duplicates allowed). Retries pending ones whose authority arrived. */
  async receive(envelopes: readonly unknown[]): Promise<DocOutcome[]> {
    const outcomes = this.process(envelopes);
    const records: DocChangeRecord[] = [];
    for (const o of outcomes) {
      if (o.result !== "applied" && o.result !== "pending") continue;
      const env = this.pendingOrApplied(o.key);
      if (env)
        records.push({
          key: o.key,
          docId: env.docId,
          envelope: env as unknown as DocChangeRecord["envelope"],
          state: o.result,
        });
    }
    if (records.length) await this.persistence.commit({ ...emptyBatch(), docChanges: records });
    return outcomes;
  }

  /** Re-check pending envelopes, e.g. after the kernel ingested the events they depend on. */
  retryPending(): Promise<DocOutcome[]> {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    return this.receive(waiting);
  }

  private envelopesByKey = new Map<string, DocChangeEnvelope>();

  private pendingOrApplied(key: string): DocChangeEnvelope | undefined {
    return this.envelopesByKey.get(key);
  }

  private process(raw: readonly unknown[]): DocOutcome[] {
    const outcomes: DocOutcome[] = [];
    const ready = new Map<string, { env: DocChangeEnvelope; bytes: Uint8Array }[]>();
    for (const item of raw) {
      const checked = this.verify(item);
      if ("reason" in checked) {
        this.rejected++;
        outcomes.push({ key: checked.key, result: "rejected", reason: checked.reason });
        continue;
      }
      const { env, bytes, key } = checked;
      if (this.applied.has(key)) {
        outcomes.push({ key, result: "duplicate" });
        continue;
      }
      const roles = this.kernel.rolesAt(env.authDeps, env.dev, env.actor);
      if (roles === null) {
        this.pending.set(key, env);
        this.envelopesByKey.set(key, env);
        outcomes.push({ key, result: "pending", reason: "missing-authority" });
        continue;
      }
      if (!DOC_EDITOR_ROLES.some((r) => roles.has(r))) {
        this.rejected++;
        outcomes.push({
          key,
          result: "rejected",
          reason: "device may not edit documents at its causal cut",
        });
        continue;
      }
      this.pending.delete(key);
      this.envelopesByKey.set(key, env);
      this.applied.add(key);
      const list = ready.get(env.docId) ?? [];
      list.push({ env, bytes });
      ready.set(env.docId, list);
      outcomes.push({ key, result: "applied" });
    }
    // Only verified, authorized change bytes ever reach Automerge (P-AUTHZ-5). Automerge buffers changes
    // whose Automerge deps are missing and applies them when the deps arrive (spike S-02).
    for (const [docId, list] of ready) {
      const doc = this.docs.get(docId) ?? baseDoc();
      const [next] = Automerge.applyChanges(
        doc,
        list.map((l) => l.bytes),
      );
      this.docs.set(docId, next);
    }
    return outcomes;
  }

  private verify(
    item: unknown,
  ): { env: DocChangeEnvelope; bytes: Uint8Array; key: string } | { key: string; reason: string } {
    const env = item as Partial<DocChangeEnvelope>;
    const key =
      typeof env.changeHash === "string" && typeof env.docId === "string"
        ? `${env.docId}#${env.changeHash}`
        : `raw:${sha256Hex(utf8(rawText(item)))}`;
    if (
      typeof item !== "object" ||
      item === null ||
      env.v !== 1 ||
      typeof env.docId !== "string" ||
      !DOC_ID.test(env.docId) ||
      typeof env.change !== "string" ||
      typeof env.changeHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(env.changeHash) ||
      typeof env.dev !== "string" ||
      typeof env.actor !== "string" ||
      typeof env.sig !== "string" ||
      !Array.isArray(env.authDeps) ||
      env.authDeps.length > 64 ||
      !env.authDeps.every((d) => typeof d === "string" && /^[0-9a-f]{64}$/.test(d)) ||
      Object.keys(item).sort().join(",") !== "actor,authDeps,change,changeHash,dev,docId,sig,v"
    ) {
      return { key, reason: "malformed envelope" };
    }
    let bytes: Uint8Array;
    let sig: Uint8Array;
    let pub: Uint8Array;
    try {
      bytes = b64uDecode(env.change);
      sig = b64uDecode(env.sig);
      pub = b64uDecode(env.dev);
    } catch {
      return { key, reason: "malformed base64url" };
    }
    if (bytes.length > MAX_CHANGE_BYTES) return { key, reason: "change too large" };
    const full = env as DocChangeEnvelope;
    if (!verifyEd25519(pub, envelopeMessage(full), sig)) return { key, reason: "bad signature" };
    let decoded: Automerge.DecodedChange;
    try {
      decoded = Automerge.decodeChange(bytes);
    } catch {
      return { key, reason: "change bytes do not decode" };
    }
    if (decoded.hash !== full.changeHash) return { key, reason: "change hash mismatch" };
    if (decoded.actor !== automergeActor(full.dev))
      return { key, reason: "change actor is not bound to the signing device" };
    return { env: full, bytes, key };
  }
}
