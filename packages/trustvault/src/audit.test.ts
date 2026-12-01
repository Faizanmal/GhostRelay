import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  auditEvents,
  checkpointConsistency,
  createCheckpoint,
  proveInclusion,
  verifyCheckpointAgainst,
  verifyCheckpointSignature,
  verifyEventInclusion,
} from "./audit";
import { FOUNDER, WS, incident, signer, sync, open, workspace } from "./test-support";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

async function ledger() {
  const field = { signer: signer(2), actor: "fran", roles: ["field" as const] };
  const k = await workspace([field]);
  const f = await open(field.signer, field.actor);
  await sync(k, f);
  await incident(f, "inc-1", "Pump vibration");
  await incident(k, "inc-2", "Door alarm");
  await sync(f, k);
  await incident(k, "inc-3", "Generator test");
  return k;
}

describe("tamper-evident audit history", () => {
  it("verifies an untouched ledger with complete chains", async () => {
    const k = await ledger();
    const r = auditEvents(WS, k.linearized());
    expect(r.ok).toBe(true);
    expect(r.verified).toBe(k.linearized().length);
    expect(r.chains).toHaveLength(2);
    expect(r.chains.every((c) => c.gaps.length === 0 && c.brokenLinks.length === 0)).toBe(true);
  });

  it("detects a deleted interior event as a chain gap", async () => {
    const events = (await ledger()).linearized();
    const victim = events.find(
      (e) => e.header.dev === FOUNDER.signer.deviceId && e.header.seq === 2,
    );
    const r = auditEvents(
      WS,
      events.filter((e) => e !== victim),
    );
    expect(r.ok).toBe(false);
    expect(r.chains.find((c) => c.dev === FOUNDER.signer.deviceId)?.gaps).toEqual([2]);
  });

  it("detects events from another workspace", async () => {
    const r = auditEvents("other-ws", (await ledger()).linearized());
    expect(r.ok).toBe(false);
    expect(r.foreignWorkspace.length).toBeGreaterThan(0);
  });

  it("property: flipping any character of any event's payload, header, id or signature is detected", async () => {
    const events = (await ledger()).linearized();
    fc.assert(
      fc.property(
        fc.nat(events.length - 1),
        fc.constantFrom("payload", "header", "id", "sig"),
        fc.nat(),
        (i, part, pos) => {
          const copy = clone(events);
          const e = copy[i]!;
          const text = JSON.stringify(e[part]);
          // Mutate one character inside a JSON string value, keeping the JSON parseable.
          const positions = [...text.matchAll(/[A-Za-z0-9]/g)].map((m) => m.index);
          const at = positions[pos % positions.length]!;
          const ch = text[at] === "a" ? "b" : "a";
          const mutated = text.slice(0, at) + ch + text.slice(at + 1);
          let value: unknown;
          try {
            value = JSON.parse(mutated);
          } catch {
            return;
          }
          (e as unknown as Record<string, unknown>)[part] = value;
          if (JSON.stringify(e) === JSON.stringify(events[i])) return;
          expect(auditEvents(WS, copy).ok).toBe(false);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("signs checkpoints whose Merkle root and inclusion proofs verify", async () => {
    const k = await ledger();
    const events = k.linearized();
    const cp = await createCheckpoint({ workspaceId: WS, events, signer: FOUNDER.signer });
    expect(cp.size).toBe(events.length);
    expect(verifyCheckpointSignature(cp)).toBe(true);
    expect(verifyCheckpointAgainst(cp, events)).toBe(true);
    for (const e of events) {
      const proof = proveInclusion(cp, events, e.id);
      if (!proof) throw new Error("no proof");
      expect(verifyEventInclusion(cp, e.id, proof)).toBe(true);
      expect(verifyEventInclusion(cp, "f".repeat(64), proof)).toBe(false);
      expect(verifyEventInclusion(cp, e.id, { ...proof, size: proof.size + 1 })).toBe(false);
    }
    expect(verifyCheckpointSignature({ ...cp, size: cp.size - 1 })).toBe(false);
    expect(verifyCheckpointSignature({ ...cp, ws: "other" })).toBe(false);
  });

  it("accepts a later checkpoint that extends history and rejects rewrites and truncation", async () => {
    const k = await ledger();
    const before = await createCheckpoint({
      workspaceId: WS,
      events: k.linearized(),
      signer: FOUNDER.signer,
    });
    await incident(k, "inc-4", "Later");
    const after = await createCheckpoint({
      workspaceId: WS,
      events: k.linearized(),
      signer: FOUNDER.signer,
    });
    expect(checkpointConsistency(before, after, k.linearized())).toEqual({ state: "consistent" });

    // Rollback: presenting the older checkpoint as the newer one.
    expect(checkpointConsistency(after, before, k.linearized()).state).toBe("inconsistent");

    // Rewrite: a different founder history at the same length (a second ledger with the same anchor).
    const rewritten = await workspace([]);
    await incident(rewritten, "inc-x", "Forged history");
    await incident(rewritten, "inc-y", "Forged history");
    await incident(rewritten, "inc-z", "Forged history");
    await incident(rewritten, "inc-w", "Forged history");
    const forged = await createCheckpoint({
      workspaceId: WS,
      events: rewritten.linearized(),
      signer: FOUNDER.signer,
    });
    const c = checkpointConsistency(before, forged, rewritten.linearized());
    expect(c.state).toBe("inconsistent");
  });
});
