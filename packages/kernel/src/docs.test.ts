import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DocumentService, type DocChangeEnvelope } from "./docs";
import { MemoryPersistence } from "./persistence/memory";
import { bootstrap, member, openKernel } from "./test-support";

const A = member(31, ["field"]);
const B = member(32, ["operator"]);
const C = member(33, ["field"]);
const VIEWER = member(34, ["viewer"]);
const DOC = "incident:inc-1:notes";

async function setup() {
  const { events } = await bootstrap([A, B, C, VIEWER]);
  const services = [];
  for (const m of [A, B, C]) {
    const persistence = new MemoryPersistence();
    const kernel = await openKernel(m, persistence);
    await kernel.ingest(events);
    services.push(
      await DocumentService.open(kernel, persistence, { signer: m.signer, actor: m.actor }),
    );
  }
  return { events, services };
}

describe("collaborative documents (Automerge behind signed envelopes)", () => {
  it("three editors converge for any delivery order with duplicates (P-CONV-2, property)", async () => {
    const { events, services } = await setup();
    const [a, b, c] = services as [DocumentService, DocumentService, DocumentService];
    // Shared starting point, then concurrent edits.
    const base = await a.edit(DOC, "Pump room flooded.");
    await b.receive([base]);
    await c.receive([base]);
    const edits: DocChangeEnvelope[] = [base];
    edits.push(await a.edit(DOC, "Pump room flooded. Power isolated."));
    edits.push(await b.edit(DOC, "Pump room flooded at 06:10."));
    edits.push(await c.edit(DOC, "Pump room flooded. Evacuated."));

    // Reference: every editor receives everything; no concurrent edit is lost.
    for (const s of services) await s.receive(edits);
    const texts = services.map((s) => s.text(DOC));
    expect(new Set(texts).size).toBe(1);
    for (const fragment of ["Power isolated", "06:10", "Evacuated"])
      expect(texts[0]).toContain(fragment);
    const reference = texts[0];
    const referenceHeads = [...(services[0]?.heads(DOC) ?? [])].sort();

    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(edits, { minLength: edits.length, maxLength: edits.length }),
        fc.array(fc.nat({ max: edits.length - 1 }), { maxLength: 4 }),
        async (order, dups) => {
          const persistence = new MemoryPersistence();
          const kernel = await openKernel(null, persistence);
          await kernel.ingest(events);
          const observer = await DocumentService.open(kernel, persistence);
          for (const env of [...order, ...dups.map((i) => edits[i]!)])
            await observer.receive([env]);
          expect(observer.text(DOC)).toBe(reference);
          expect([...observer.heads(DOC)].sort()).toEqual(referenceHeads);
        },
      ),
      { numRuns: 20 },
    );
  }, 120_000);

  it("rejects tampered envelopes, unbound actors and non-editors before Automerge sees them (P-AUTHZ-5, P-TAMP-5)", async () => {
    const { events, services } = await setup();
    const [a] = services as [DocumentService];
    const env = await a.edit(DOC, "Original");
    const persistence = new MemoryPersistence();
    const kernel = await openKernel(null, persistence);
    await kernel.ingest(events);
    const observer = await DocumentService.open(kernel, persistence);
    const out = await observer.receive([
      { ...env, sig: env.sig.replace(/^./, (ch) => (ch === "A" ? "B" : "A")) },
      { ...env, authDeps: [] },
      { ...env, change: env.change.slice(0, -4) + "AAAA" },
      { ...env, dev: B.signer.deviceId },
      { ...env, extra: 1 },
    ]);
    expect(out.every((o) => o.result === "rejected")).toBe(true);
    expect(observer.text(DOC)).toBe("");

    // A viewer's correctly signed change is still refused: viewers may not edit.
    const viewerKernel = await openKernel(VIEWER);
    await viewerKernel.ingest(events);
    const viewerDocs = await DocumentService.open(viewerKernel, new MemoryPersistence(), {
      signer: VIEWER.signer,
      actor: VIEWER.actor,
    });
    await expect(viewerDocs.edit(DOC, "nope")).rejects.toThrow("not allowed");

    expect((await observer.receive([env]))[0]?.result).toBe("applied");
    expect(observer.text(DOC)).toBe("Original");
  });

  it("holds changes whose ledger authority has not arrived, then applies them", async () => {
    const { events, services } = await setup();
    const [a] = services as [DocumentService];
    const env = await a.edit(DOC, "Needs authority");
    const persistence = new MemoryPersistence();
    const kernel = await openKernel(null, persistence);
    const observer = await DocumentService.open(kernel, persistence);
    expect((await observer.receive([env]))[0]).toMatchObject({
      result: "pending",
      reason: "missing-authority",
    });
    await kernel.ingest(events);
    expect((await observer.retryPending())[0]?.result).toBe("applied");
    expect(observer.text(DOC)).toBe("Needs authority");
    // Restart: documents are rebuilt from stored, re-verified changes.
    const restarted = await DocumentService.open(kernel, persistence);
    expect(restarted.text(DOC)).toBe("Needs authority");
  });
});
