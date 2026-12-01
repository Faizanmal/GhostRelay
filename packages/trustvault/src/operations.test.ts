/** Custody, revocation reconciliation, security alerts, evidence storage and the CLI, on real kernels. */
import { payloadDigest, sha256Hex, signHeader } from "@ghostrelay/kernel/core";
import { describe, expect, it } from "vitest";
import { acknowledgeAlert, alertId, detectAlerts, listAlerts, raiseAlerts } from "./alerts";
import { createCheckpoint } from "./audit";
import { sealBundle } from "./bundle";
import { runCli } from "./cli-core";
import { custodyHistory, recordCustody } from "./custody";
import { inspectDevices, reconcileRevocations } from "./devices";
import { buildEvidencePackage } from "./package";
import { EvidenceStore, MemoryBlobBackend } from "./store";
import {
  ANCHORS,
  FOUNDER,
  TEST_COST,
  WS,
  incident,
  open,
  signer,
  sync,
  workspace,
} from "./test-support";

const bytes = (t: string) => new TextEncoder().encode(t);

describe("content-addressed evidence store", () => {
  it("addresses by SHA-256, deduplicates, and refuses to serve corrupted bytes", async () => {
    const backend = new MemoryBlobBackend();
    const store = new EvidenceStore(backend, 1024);
    const a = await store.put(bytes("meter photo"));
    expect(a.address).toBe(sha256Hex(bytes("meter photo")));
    expect((await store.put(bytes("meter photo"))).existed).toBe(true);
    backend.blobs.set(a.address, bytes("swapped photo"));
    expect((await store.read(a.address)).state).toBe("corrupt");
    await expect(store.get(a.address)).rejects.toThrow(/corrupt/);
    expect((await store.audit())[0]?.state).toBe("corrupt");
    // Re-storing the genuine bytes repairs the entry.
    expect((await store.put(bytes("meter photo"))).existed).toBe(false);
    expect(await store.get(a.address)).toEqual(bytes("meter photo"));
    await expect(store.put(new Uint8Array(2048))).rejects.toThrow(/limit/);
    await expect(store.put(new Uint8Array())).rejects.toThrow(/empty/);
    await expect(store.read("../etc/passwd")).rejects.toThrow(/invalid address/);
  });
});

describe("chain of custody", () => {
  it("records a consistent handover and flags a step by someone who never received the item", async () => {
    const fran = { signer: signer(2), actor: "fran", roles: ["field" as const] };
    const sam = { signer: signer(3), actor: "sam", roles: ["field" as const] };
    const k = await workspace([fran, sam]);
    const f = await open(fran.signer, fran.actor);
    const s = await open(sam.signer, sam.actor);
    await sync(k, f);
    const sha = sha256Hex(bytes("seized logger"));
    await recordCustody(f, { sha256: sha, action: "collected", location: "Substation 4" });
    await recordCustody(f, { sha256: sha, action: "transferred", to: "founder" });
    await sync(f, k);
    await recordCustody(k, { sha256: sha, action: "received" });
    await recordCustody(k, { sha256: sha, action: "sealed", note: "bag 1182" });
    const clean = custodyHistory(k, sha);
    expect(clean.steps.map((x) => x.action)).toEqual([
      "collected",
      "transferred",
      "received",
      "sealed",
    ]);
    expect(clean.breaks).toBe(0);
    expect(clean.custodian).toBe("founder");
    expect(clean.steps[1]?.from).toBe("fran");

    await sync(k, s);
    await recordCustody(s, { sha256: sha, action: "stored", location: "Sam's van" });
    await sync(s, k);
    const broken = custodyHistory(k, sha);
    expect(broken.breaks).toBe(1);
    expect(broken.steps.at(-1)?.problems.join()).toMatch(/sealed|held it/);
    await expect(recordCustody(k, { sha256: sha, action: "transferred" })).rejects.toThrow(
      /recipient/,
    );
  });
});

async function partitionedRevocation() {
  const fran = { signer: signer(2), actor: "fran", roles: ["field" as const] };
  const k = await workspace([fran]);
  const f = await open(fran.signer, fran.actor);
  await sync(k, f);
  await incident(f, "inc-1", "Before removal");
  await sync(f, k);
  await k.append({
    type: "workspace.device.removed",
    aggregate: { type: "workspace", id: WS },
    payload: { device: fran.signer.deviceId, reason: "compromised" },
  });
  const late1 = await incident(f, "inc-2", "Concurrent with removal");
  const late2 = await incident(f, "inc-3", "Also concurrent");
  await sync(f, k);
  return { k, f, fran, late: [late1, late2] };
}

describe("device revocation reconciliation", () => {
  it("lists the removed device's concurrent events and the aggregates they touched", async () => {
    const { k, fran, late } = await partitionedRevocation();
    const cases = reconcileRevocations(k);
    expect(cases).toHaveLength(1);
    expect(cases[0]?.device).toBe(fran.signer.deviceId);
    expect(cases[0]?.concurrent.map((c) => c.id).sort()).toEqual(late.map((e) => e.id).sort());
    expect(cases[0]?.affectedAggregates).toEqual(["incident:inc-2", "incident:inc-3"]);
    // Concurrent events stay in the ledger but are excluded from read models.
    expect(late.every((e) => k.eventStatus(e.id) === "SUSPECT")).toBe(true);
    const d = inspectDevices(k, ANCHORS).find((x) => x.kid === fran.signer.deviceId);
    expect(d).toMatchObject({ status: "removed", events: { total: 3, valid: 1, suspect: 2 } });
  });

  it("rejects events whose causal past already contains the removal (unauthorized sync)", async () => {
    const { k, f, fran } = await partitionedRevocation();
    await sync(k, f); // the device now knows it was removed
    // Forge an event as the removed device on top of a history that includes the removal.
    const head = f
      .linearized()
      .filter((e) => e.header.dev === fran.signer.deviceId)
      .at(-1)!;
    const forged = await signHeader(
      {
        ...head.header,
        seq: head.header.seq + 1,
        prev: head.id,
        deps: k.headIds().filter((id) => id !== head.id),
        lamport: Math.max(...k.linearized().map((e) => e.header.lamport)) + 1,
        agg: { type: "incident", id: "inc-9" },
        payloadDigest: payloadDigest({ assetId: null, severity: 1, title: "x" }),
      },
      { assetId: null, severity: 1, title: "x" },
      fran.signer,
    );
    const [outcome] = await k.ingest([forged]);
    expect(outcome?.result).toBe("quarantined");
  });
});

describe("security alerting", () => {
  it("raises deterministic alerts once, across scans and nodes, and records acknowledgement", async () => {
    const { k, late } = await partitionedRevocation();
    const store = new EvidenceStore(new MemoryBlobBackend());
    const found = await detectAlerts(k, { store });
    const revoked = found.find((a) => a.kind === "revoked-device-activity");
    expect(revoked?.severity).toBe("critical");
    expect(revoked?.evidence.sort()).toEqual(late.map((e) => e.id).sort());

    // A second admin node that will scan independently (partitioned from the first).
    const admin2 = { signer: signer(4), actor: "ada", roles: ["admin" as const] };
    await k.append({
      type: "workspace.device.admitted",
      aggregate: { type: "workspace", id: WS },
      payload: { device: admin2.signer.deviceId, actor: "ada", roles: ["admin"], label: "ada" },
    });
    const a2 = await open(admin2.signer, "ada");
    await sync(k, a2);

    const first = await raiseAlerts(k, found);
    expect(first.length).toBe(found.length);
    expect(await raiseAlerts(k, await detectAlerts(k, { store }))).toHaveLength(0);

    // The second node converges on the same alert id; the duplicate folds into one alert.
    await raiseAlerts(a2, await detectAlerts(a2));
    await sync(a2, k);
    const alerts = listAlerts(k);
    const one = alerts.find((a) => a.kind === "revoked-device-activity");
    expect(one?.raisedCount).toBe(2);
    expect(alerts.filter((a) => a.kind === "revoked-device-activity")).toHaveLength(1);

    await acknowledgeAlert(k, one?.id ?? "", "investigating", "calling the site lead");
    expect(listAlerts(k).find((a) => a.id === one?.id)?.status).toBe("investigating");
  });

  it("alerts on corrupted evidence, quarantined input and checkpoint rollback", async () => {
    const k = await workspace();
    const backend = new MemoryBlobBackend();
    const store = new EvidenceStore(backend);
    const { address } = await store.put(bytes("gauge photo"));
    backend.blobs.set(address, bytes("tampered"));
    const bogus = { ...k.linearized()[0]!, sig: "A".repeat(86) };
    await k.ingest([{ ...bogus, id: "0".repeat(64) }]);
    const older = await createCheckpoint({
      workspaceId: WS,
      events: k.linearized(),
      signer: FOUNDER.signer,
    });
    await incident(k, "inc-1", "x");
    const newer = await createCheckpoint({
      workspaceId: WS,
      events: k.linearized(),
      signer: FOUNDER.signer,
    });
    const kinds = (
      await detectAlerts(k, { store, trustedCheckpoint: newer, currentCheckpoint: older })
    ).map((a) => a.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(["evidence-mismatch", "quarantined-events", "checkpoint-rollback"]),
    );
    expect(alertId("equivocation", "x")).toBe(alertId("equivocation", "x"));
  });
});

describe("trustvault CLI", () => {
  it("verifies a sealed bundle with a passphrase from the environment and pinned anchors", async () => {
    const k = await workspace();
    await incident(k, "inc-1", "Transformer fire");
    const { pkg, files } = await buildEvidencePackage({
      kernel: k,
      signer: FOUNDER.signer,
      actor: FOUNDER.actor,
      anchors: ANCHORS,
      subject: { type: "incident", id: "inc-1" },
      select: (e) => e.header.agg.id === "inc-1",
    });
    const bundle = JSON.stringify(
      sealBundle(pkg, files, {
        kind: "passphrase",
        passphrase: "bundle passphrase 1",
        cost: TEST_COST,
      }),
    );
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      readText: () => Promise.resolve(bundle),
      env: { TV_PASS: "bundle passphrase 1" },
      out: (t: string) => out.push(t),
      err: (t: string) => err.push(t),
    };
    const anchors = `${FOUNDER.signer.deviceId}=${FOUNDER.actor}`;
    expect(
      await runCli(["verify", "b.json", "--passphrase-env", "TV_PASS", "--anchors", anchors], io),
    ).toBe(0);
    expect(out.join("\n")).toMatch(/OVERALL: VALID/);
    expect(out.join("\n")).not.toContain("bundle passphrase 1");
    expect(await runCli(["verify", "b.json", "--passphrase-env", "TV_PASS"], io)).toBe(1); // self-asserted anchors
    expect(await runCli(["verify", "b.json", "--passphrase-env", "MISSING"], io)).toBe(2);
    expect(await runCli(["verify"], io)).toBe(2);
    expect(await runCli(["fingerprint", FOUNDER.signer.deviceId], io)).toBe(0);
  });
});
