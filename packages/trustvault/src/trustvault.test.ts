import {
  Kernel,
  MemoryPersistence,
  sha256Hex,
  softwareSigner,
  type SignedEvent,
} from "@ghostrelay/kernel/core";
import { describe, expect, it } from "vitest";
import {
  createEvidencePack,
  evidenceMatches,
  separationOfDuties,
  verifiedHistory,
  verifyEvidencePack,
} from "./index";

const WS = "ws-tv";
const signer = (n: number) => {
  const seed = new Uint8Array(32);
  seed[0] = n;
  seed[1] = 9;
  return softwareSigner(seed);
};
const founderSigner = signer(1);
const anchors = { [founderSigner.deviceId]: "founder" };

async function setup() {
  const kernel = await Kernel.open({
    workspaceId: WS,
    persistence: new MemoryPersistence(),
    anchors,
    signer: founderSigner,
    actor: "founder",
  });
  await kernel.append({
    type: "workspace.created",
    aggregate: { type: "workspace", id: WS },
    payload: { name: "TV" },
  });
  await kernel.append({
    type: "workspace.site.defined",
    aggregate: { type: "workspace", id: WS },
    payload: { siteId: "s1", name: "Depot" },
  });
  await kernel.append({
    type: "asset.registered",
    aggregate: { type: "asset", id: "pump-1" },
    payload: { name: "Pump", kind: "pump", siteId: "s1" },
  });
  await kernel.append({
    type: "asset.status.set",
    aggregate: { type: "asset", id: "pump-1" },
    payload: { status: "degraded", reason: "vibration" },
  });
  return kernel;
}

const aboutPump = (e: SignedEvent) => e.header.agg.type === "asset" && e.header.agg.id === "pump-1";

describe("TrustVault", () => {
  it("verifies a history and detects a tampered payload", async () => {
    const kernel = await setup();
    const h = verifiedHistory(kernel, aboutPump);
    expect(h.ok).toBe(true);
    expect(h.events.map((e) => e.type)).toEqual(["asset.registered", "asset.status.set"]);
    expect(h.events.every((e) => e.signature === "verified" && e.ledgerStatus === "VALID")).toBe(
      true,
    );

    // A copy of an event with an edited payload no longer matches its signed digest.
    const original = kernel.linearized().find((e) => e.header.type === "asset.status.set");
    if (!original) throw new Error("missing event");
    const forged = {
      ...original,
      payload: { ...original.payload, status: "operational" },
    } as SignedEvent;
    const fake = { linearized: () => [forged], eventStatus: () => "VALID" } as unknown as Kernel;
    const bad = verifiedHistory(fake, () => true);
    expect(bad.ok).toBe(false);
    expect(bad.events[0]?.signature).toBe("invalid");
    expect(bad.events[0]?.problem).toBeTruthy();
  });

  it("signs an evidence pack that verifies offline and fails on tampering", async () => {
    const kernel = await setup();
    const file = new TextEncoder().encode("photo bytes");
    await kernel.append({
      type: "asset.renamed",
      aggregate: { type: "asset", id: "pump-1" },
      payload: { name: "Pump A" },
    });
    const pack = await createEvidencePack({
      kernel,
      signer: founderSigner,
      actor: "founder",
      workspaceId: WS,
      anchors,
      subject: { type: "asset", id: "pump-1" },
      select: aboutPump,
      now: () => 1_700_000_000_000,
    });
    expect(pack.events.some((e) => e.header.type === "workspace.created")).toBe(true);
    expect(verifyEvidencePack(pack)).toEqual({ ok: true, problems: [] });

    const json = JSON.parse(JSON.stringify(pack)) as typeof pack;
    expect(verifyEvidencePack(json).ok).toBe(true);

    const reSubject = { ...json, subject: { type: "asset", id: "other" } };
    expect(verifyEvidencePack(reSubject).problems).toContain("pack signature does not verify");

    const ev = json.events.find((e) => e.header.type === "asset.status.set");
    if (!ev) throw new Error("missing event");
    (ev.payload as Record<string, unknown>)["reason"] = "edited";
    const r = verifyEvidencePack(json);
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.includes("pack signature"))).toBe(true);
    expect(r.problems.some((p) => p.startsWith("event "))).toBe(true);

    expect(evidenceMatches(file, sha256Hex(file), file.length)).toBe(true);
    expect(evidenceMatches(file, sha256Hex(new TextEncoder().encode("other")))).toBe(false);
  });

  it("rejects a pack whose events come from a device the pack does not show as admitted", async () => {
    const kernel = await setup();
    const pack = await createEvidencePack({
      kernel,
      signer: founderSigner,
      actor: "founder",
      workspaceId: WS,
      anchors,
      subject: { type: "asset", id: "pump-1" },
      select: aboutPump,
    });
    // Claim different anchors: the founder's events are no longer attributable and the creator key is unchanged.
    const other = signer(5);
    const r = verifyEvidencePack({ ...pack, anchors: { [other.deviceId]: "someone" } });
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.includes("not show as admitted"))).toBe(true);
  });

  it("enforces separation of duties", () => {
    expect(separationOfDuties("alice", ["bob", null]).ok).toBe(true);
    const r = separationOfDuties("bob", ["bob", "carol"]);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/separation of duties/);
  });
});
