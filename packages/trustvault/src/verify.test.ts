import { sha256Hex, type Kernel, type SignedEvent } from "@ghostrelay/kernel/core";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { recordCustody } from "./custody";
import { parsePackage, verifyManifest, type EvidencePackage } from "./manifest";
import { buildEvidencePackage, recordManifest } from "./package";
import { EvidenceStore, MemoryBlobBackend } from "./store";
import { ANCHORS, FOUNDER, WS, incident, open, signer, sync, workspace } from "./test-support";
import { verifyEvidencePackage } from "./verify";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const enc = new TextEncoder();
const PHOTO = enc.encode("JPEG bytes of the cracked housing");
const aboutIncident = (id: string) => (e: SignedEvent) =>
  (e.header.agg.type === "incident" && e.header.agg.id === id) ||
  (e.header.agg.type === "evidence_item" && e.header.agg.id === sha256Hex(PHOTO));

async function scenario() {
  const field = { signer: signer(2), actor: "fran", roles: ["field" as const] };
  const k = await workspace([field]);
  const f = await open(field.signer, field.actor);
  await sync(k, f);
  const store = new EvidenceStore(new MemoryBlobBackend());
  const { address } = await store.put(PHOTO);
  await incident(f, "inc-1", "Cracked pump housing");
  await recordCustody(f, { sha256: address, action: "collected", location: "Depot bay 3" });
  await recordCustody(f, { sha256: address, action: "transferred", to: FOUNDER.actor });
  await sync(f, k);
  await recordCustody(k, { sha256: address, action: "received" });
  await recordCustody(k, { sha256: address, action: "sealed" });
  return { k, f, field, store, address };
}

async function pack(k: Kernel, store: EvidenceStore, id = "inc-1") {
  return buildEvidencePackage({
    kernel: k,
    signer: FOUNDER.signer,
    actor: FOUNDER.actor,
    anchors: ANCHORS,
    subject: { type: "incident", id },
    select: aboutIncident(id),
    store,
    describe: () => ({ name: "housing.jpg", mime: "image/jpeg" }),
  });
}

describe("evidence verification interface", () => {
  it("reports valid for an untouched package with pinned anchors", async () => {
    const { k, store, address } = await scenario();
    const { pkg, files, missing } = await pack(k, store);
    expect(missing).toEqual([]);
    expect(verifyManifest(pkg.manifest)).toEqual({ ok: true });
    const r = verifyEvidencePackage(pkg, files, { anchors: ANCHORS });
    expect(r.overall).toBe("valid");
    expect(r.items).toEqual([
      expect.objectContaining({ sha256: address, state: "valid", name: "housing.jpg" }),
    ]);
    expect(r.events.every((e) => e.state === "valid" && e.included === "proven")).toBe(true);
    expect(r.checkpoint.state).toBe("valid");
    expect(r.scope.join(" ")).toMatch(/does not prove that the recorded facts are accurate/);
    // Round trip through JSON text with the untrusted-input parser.
    const again = verifyEvidencePackage(parsePackage(JSON.stringify(pkg)), files, {
      anchors: ANCHORS,
    });
    expect(again.overall).toBe("valid");
    // The export itself is recorded in the ledger.
    const recorded = await recordManifest(k, pkg.manifest);
    expect(k.eventStatus(recorded.id)).toBe("VALID");
    expect(recorded.payload).toMatchObject({ manifestId: pkg.manifest.manifestId, items: 1 });
  });

  it("caps the result at unknown-trust when anchors are only self-asserted", async () => {
    const { k, store } = await scenario();
    const { pkg, files } = await pack(k, store);
    const r = verifyEvidencePackage(pkg, files);
    expect(r.anchorsSource).toBe("self-asserted");
    expect(r.overall).toBe("unknown-trust");
  });

  it("reports unknown-trust for a package signed under different anchors", async () => {
    const { k, store } = await scenario();
    const { pkg, files } = await pack(k, store);
    const r = verifyEvidencePackage(pkg, files, { anchors: { [signer(9).deviceId]: "someone" } });
    expect(r.overall).toBe("unknown-trust");
    expect(r.events.every((e) => e.state === "unknown-trust")).toBe(true);
  });

  it("reports invalid for modified file bytes and missing for absent files", async () => {
    const { k, store, address } = await scenario();
    const { pkg, files } = await pack(k, store);
    const bad = { [address]: enc.encode("a different photo") };
    const r = verifyEvidencePackage(pkg, bad, { anchors: ANCHORS });
    expect(r.overall).toBe("invalid");
    expect(r.items[0]?.state).toBe("invalid");
    const none = verifyEvidencePackage(pkg, {}, { anchors: ANCHORS });
    expect(none.items[0]?.state).toBe("missing");
    expect(none.overall).toBe("unknown-trust");
    expect(files[address]).toBeDefined();
  });

  it("reports invalid for a forged event, an edited manifest, or a removed event", async () => {
    const { k, store } = await scenario();
    const { pkg, files } = await pack(k, store);

    const forged = clone(pkg);
    const ev = forged.events.find((e) => e.header.type === "incident.declared")!;
    (ev.payload as Record<string, unknown>)["title"] = "Nothing happened";
    const r1 = verifyEvidencePackage(forged, files, { anchors: ANCHORS });
    expect(r1.overall).toBe("invalid");
    expect(r1.events.find((e) => e.id === ev.id)?.state).toBe("invalid");

    const relabeled = clone(pkg);
    relabeled.manifest.subject = { type: "incident", id: "inc-9" };
    expect(verifyEvidencePackage(relabeled, files, { anchors: ANCHORS }).manifest.state).toBe(
      "invalid",
    );

    const dropped = clone(pkg);
    dropped.events = dropped.events.filter((e) => e.header.type !== "evidence.custody.recorded");
    const r3 = verifyEvidencePackage(dropped, files, { anchors: ANCHORS });
    expect(r3.overall).toBe("invalid");
    expect(r3.manifest.reasons.join()).toMatch(/missing/);
  });

  it("reports invalid for events from another workspace (cross-tenant)", async () => {
    const { k, store } = await scenario();
    const { pkg, files } = await pack(k, store);
    const other = await open(FOUNDER.signer, FOUNDER.actor, { ws: "ws-other" });
    await other.append({
      type: "workspace.created",
      aggregate: { type: "workspace", id: "ws-other" },
      payload: { name: "Other tenant" },
    });
    const foreign = clone(pkg);
    foreign.events.push(...other.linearized());
    const r = verifyEvidencePackage(foreign, files, { anchors: ANCHORS });
    expect(r.overall).toBe("invalid");
    expect(r.events.some((e) => e.reasons.join().includes("ws-other"))).toBe(true);
  });

  it("reports revoked-device for events concurrent with a removal, valid for earlier ones", async () => {
    const { k, f, store, field } = await scenario();
    // Partition: the admin removes the field device while the device keeps working offline.
    await k.append({
      type: "workspace.device.removed",
      aggregate: { type: "workspace", id: WS },
      payload: { device: field.signer.deviceId, reason: "tablet reported stolen" },
    });
    await incident(f, "inc-1b", "Written after the theft");
    await f.append({
      type: "incident.note.added",
      aggregate: { type: "incident", id: "inc-1" },
      payload: { noteId: "n1", text: "all clear, nothing to see" },
    });
    await sync(f, k);
    const { pkg, files } = await pack(k, store);
    const r = verifyEvidencePackage(pkg, files, { anchors: ANCHORS });
    expect(r.overall).toBe("revoked-device");
    const states = Object.fromEntries(
      r.events.map((e) => [e.type + (e.dev === field.signer.deviceId ? ":fran" : ""), e.state]),
    );
    expect(states["incident.declared:fran"]).toBe("valid");
    expect(states["incident.note.added:fran"]).toBe("revoked-device");
    expect(r.devices.find((d) => d.kid === field.signer.deviceId)?.status).toBe("removed");
  });

  it("property: no single-character mutation of a package's JSON yields an overall valid report for different content", async () => {
    const { k, store } = await scenario();
    const { pkg, files } = await pack(k, store);
    const text = JSON.stringify(pkg);
    const positions = [...text.matchAll(/[A-Za-z0-9]/g)].map((m) => m.index);
    fc.assert(
      fc.property(fc.nat(positions.length - 1), (n) => {
        const at = positions[n]!;
        const mutated = text.slice(0, at) + (text[at] === "a" ? "b" : "a") + text.slice(at + 1);
        let parsed: EvidencePackage;
        try {
          parsed = parsePackage(mutated);
        } catch {
          return; // rejected at the trust boundary
        }
        const r = verifyEvidencePackage(parsed, files, { anchors: ANCHORS });
        expect(r.overall).not.toBe("valid");
      }),
      { numRuns: 1000 },
    );
  });
});
