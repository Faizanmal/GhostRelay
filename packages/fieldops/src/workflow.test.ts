/**
 * Complete FieldOps workflow across three replicas over RelayNet (loopback transport, real sessions, sealed
 * frames, deferred file sync): asset and passport -> template -> recurring due list -> inspection with
 * checklist, findings and photo -> incident -> work order with tasks and assignment -> offline work with
 * evidence while others edit concurrently -> reconnection and convergence -> concurrent approval/rejection
 * (deny-overrides) -> approval with separation of duties -> close -> handover -> calendar -> TrustVault
 * verified history and evidence pack -> restart from persistence.
 */
import { describe, expect, it } from "vitest";
import { verifyEvidencePack } from "@ghostrelay/trustvault";
import { FieldOpsError } from "./commands";
import { addDays } from "./days";
import {
  activity,
  calendar,
  dashboard,
  dueInspections,
  evidenceFileState,
  evidenceFor,
  exportEvidencePack,
  fieldOpsConflicts,
  inspectionView,
  myWork,
  searchAssets,
  unsyncedByTarget,
  workOrderDetail,
} from "./queries";
import {
  LoopbackNetwork,
  anchors,
  converged,
  founder,
  keepConnected,
  openKernel,
  replica,
  signer,
  waitFor,
  type Replica,
} from "./test-support";

const TODAY = 20261114;
const BEA = { signer: signer(2), actor: "bea", roles: ["operator" as const] };
const CAI = { signer: signer(3), actor: "cai", roles: ["field" as const] };
const photo = (seed: number, n = 120_000) => new Uint8Array(n).map((_, i) => (i * seed + 17) & 255);

async function rejectsWith(p: Promise<unknown>, code: string): Promise<void> {
  await expect(p).rejects.toMatchObject({ code });
}

function partitionAll(net: LoopbackNetwork) {
  net.partition("f", "b");
  net.partition("b", "c");
  net.partition("c", "f");
}

describe("FieldOps end-to-end workflow", () => {
  it("runs from asset creation to approval across three replicas with offline work and reconciliation", async () => {
    const f = await founder([BEA, CAI]);
    const b = await replica("b", BEA.signer, BEA.actor);
    const c = await replica("c", CAI.signer, CAI.actor);
    const all: Replica[] = [f, b, c];
    const net = new LoopbackNetwork(7);
    const links = [keepConnected(net, f, b), keepConnected(net, b, c), keepConnected(net, c, f)];
    const sync = async (what: string) => waitFor(() => converged(all), 30_000, what);
    try {
      await sync("genesis");

      // ---- asset and passport (operator)
      const pump = await b.run({
        op: "asset.register",
        assetId: "pump-7",
        name: "Raw water pump 7",
        kind: "pump",
        siteId: "site-north",
      });
      await b.run({ op: "passport.update", assetId: pump, field: "serial", value: "KSB-77-0012" });
      await b.run({ op: "passport.update", assetId: pump, field: "manufacturer", value: "KSB" });
      await b.run({
        op: "passport.update",
        assetId: pump,
        field: "installedOn",
        value: "2019-04-02",
      });
      await b.run({ op: "passport.update", assetId: pump, field: "criticality", value: "high" });
      await rejectsWith(
        b.run({ op: "passport.update", assetId: pump, field: "installedOn", value: "02/04/2019" }),
        "PreconditionFailed",
      );
      await rejectsWith(
        c.run({ op: "asset.register", name: "Rogue", kind: "pump", siteId: "site-north" }),
        "AuthzError",
      );

      // ---- template, team, recurring due list
      const tpl = await b.run({
        op: "template.define",
        templateId: "tpl-pump-monthly",
        name: "Pump monthly check",
        assetKind: "pump",
        everyDays: 30,
        items: [
          { itemId: "seal", label: "Mechanical seal dry", kind: "check", required: true },
          {
            itemId: "pressure",
            label: "Discharge pressure (bar)",
            kind: "number",
            required: true,
            min: 0,
            max: 16,
          },
          {
            itemId: "condition",
            label: "Coupling condition",
            kind: "choice",
            required: true,
            options: ["good", "worn", "damaged"],
          },
          { itemId: "remarks", label: "Remarks", kind: "text", required: false },
        ],
      });
      const team = await b.run({
        op: "team.define",
        teamId: "team-mech",
        name: "Mechanics",
        siteId: "site-north",
      });
      await b.run({ op: "team.addMember", teamId: team, member: "cai" });
      await rejectsWith(
        b.run({ op: "team.addMember", teamId: team, member: "nobody" }),
        "PreconditionFailed",
      );
      expect(dueInspections(b.kernel, TODAY)).toMatchObject([
        { assetId: pump, templateId: tpl, status: "due", nextDue: null },
      ]);
      expect(searchAssets(b.kernel, { text: "ksb 77" }).map((a) => a.id)).toEqual([pump]);

      const insp = await b.run({
        op: "inspection.schedule",
        inspectionId: "insp-1",
        assetId: pump,
        templateId: tpl,
        dueDay: TODAY,
      });
      await sync("planning");

      // ---- inspection by the field technician
      expect(myWork(c.kernel, "cai", TODAY).teams).toEqual([team]);
      expect(dueInspections(c.kernel, TODAY)[0]?.status).toBe("scheduled");
      await c.run({
        op: "inspection.answer",
        inspectionId: insp,
        itemId: "seal",
        value: false,
        note: "drip at gland",
      });
      await rejectsWith(
        c.run({ op: "inspection.answer", inspectionId: insp, itemId: "pressure", value: 17 }),
        "ValidationError",
      );
      await rejectsWith(
        c.run({
          op: "inspection.answer",
          inspectionId: insp,
          itemId: "condition",
          value: "broken",
        }),
        "ValidationError",
      );
      await c.run({ op: "inspection.answer", inspectionId: insp, itemId: "pressure", value: 9 });
      expect(inspectionView(c.kernel, insp)?.missingRequired).toEqual(["condition"]);
      await c.run({
        op: "inspection.answer",
        inspectionId: insp,
        itemId: "condition",
        value: "worn",
      });
      await c.run({
        op: "inspection.finding",
        inspectionId: insp,
        severity: 4,
        text: "Seal leaking, about 1 drop per second",
      });
      const inspectionPhoto = photo(3);
      await c.run({
        op: "evidence.attach",
        target: { type: "inspection", id: insp },
        bytes: inspectionPhoto,
        name: "seal.jpg",
        mime: "image/jpeg",
        note: "gland",
      });
      await rejectsWith(
        c.run({ op: "inspection.decide", inspectionId: insp, result: "fail", basis: "leak" }),
        "AuthzError",
      );
      const incident = await c.run({
        op: "incident.declare",
        incidentId: "inc-leak",
        title: "Seal leak on pump 7",
        severity: 3,
        assetId: pump,
      });
      await c.run({
        op: "asset.setStatus",
        assetId: pump,
        status: "degraded",
        reason: "seal leak",
      });
      await rejectsWith(
        c.run({ op: "asset.setStatus", assetId: pump, status: "operational", reason: "x" }),
        "AuthzError",
      );
      await sync("inspection results");

      // ---- decision, work order, tasks, assignment (operator)
      await b.run({
        op: "inspection.decide",
        inspectionId: insp,
        result: "fail",
        basis: "seal leak",
      });
      await b.run({ op: "inspection.close", inspectionId: insp });
      const wo = await b.run({
        op: "workorder.create",
        workOrderId: "wo-1",
        title: "Replace mechanical seal on pump 7",
        description: "Isolate, replace seal kit, pressure test.",
        priority: "high",
        assetId: pump,
        dueDay: addDays(TODAY, 2),
        requiresApproval: true,
        origin: { type: "incident", id: incident },
      });
      const tasks: string[] = [];
      for (const title of [
        "Isolate and lock out pump 7",
        "Replace seal kit",
        "Pressure test at 10 bar",
      ]) {
        const t = await b.run({
          op: "task.create",
          title,
          workOrderId: wo,
          dueDay: addDays(TODAY, 1),
        });
        await b.run({ op: "task.assign", taskId: t, assignee: "cai" });
        tasks.push(t);
      }
      await b.run({ op: "workorder.assign", workOrderId: wo, assignee: "cai", teamId: team });
      await sync("work order planned");
      expect(myWork(c.kernel, "cai", TODAY).workOrders.map((w) => w.id)).toEqual([wo]);
      expect(myWork(c.kernel, "cai", TODAY).tasks).toHaveLength(3);
      await c.run({ op: "workorder.transition", workOrderId: wo, to: "in_progress" });
      await sync("started");

      // ---- partition: c works offline while f and b edit concurrently
      partitionAll(net);
      for (const t of tasks.slice(0, 2)) {
        await c.run({ op: "task.transition", taskId: t, to: "in_progress" });
        await c.run({ op: "task.transition", taskId: t, to: "done" });
      }
      await c.run({
        op: "task.check",
        taskId: tasks[1] ?? "",
        itemId: "torque",
        label: "Gland bolts torqued to 25 Nm",
      });
      await rejectsWith(
        c.run({ op: "workorder.transition", workOrderId: wo, to: "completed" }),
        "PreconditionFailed",
      );
      await c.run({ op: "task.transition", taskId: tasks[2] ?? "", to: "in_progress" });
      await c.run({
        op: "task.transition",
        taskId: tasks[2] ?? "",
        to: "done",
        note: "held 10 bar for 15 min",
      });
      const sealPhoto = photo(5, 300_000);
      await c.run({
        op: "evidence.attach",
        target: { type: "workorder", id: wo },
        bytes: sealPhoto,
        name: "new-seal.jpg",
        mime: "image/jpeg",
        note: "installed",
      });
      await c.run({
        op: "comment.add",
        target: { type: "workorder", id: wo },
        text: "Old seal faces scored. Kept for analysis.",
      });
      await c.run({
        op: "workorder.transition",
        workOrderId: wo,
        to: "completed",
        note: "seal replaced, tested",
      });
      await rejectsWith(
        c.run({ op: "workorder.decide", workOrderId: wo, decision: "approve" }),
        "SeparationOfDuties",
      );
      await rejectsWith(
        c.kernel.append({
          type: "workorder.approval.decided",
          aggregate: { type: "workorder", id: wo },
          payload: { decision: "approve", note: "" },
        }),
        "AuthzError",
      );
      expect(c.kernel.status().unsynced).toBeGreaterThan(5);
      expect(unsyncedByTarget(c.kernel).get(`workorder:${wo}`)).toBeGreaterThan(3);
      expect(
        await evidenceFileState(
          c.store,
          evidenceFor(c.kernel, { type: "workorder", id: wo })[0] ?? ({} as never),
        ),
      ).toEqual({ state: "verified", sharedWith: 0 });

      await b.run({ op: "workorder.priority", workOrderId: wo, priority: "critical" });
      await f.run({ op: "workorder.priority", workOrderId: wo, priority: "normal" });
      await b.run({
        op: "passport.update",
        assetId: pump,
        field: "location",
        value: "Hall B, bay 3",
      });
      await f.run({
        op: "passport.update",
        assetId: pump,
        field: "location",
        value: "Hall B, bay 4",
      });
      await f.run({ op: "workorder.reschedule", workOrderId: wo, dueDay: addDays(TODAY, 5) });
      expect(f.kernel.get("fo_workorders", wo)?.["status"]).toBe("in_progress"); // f has not seen c's work

      // ---- reconnection and convergence, including files
      net.healAll();
      await sync("reconciliation");
      for (const r of all) {
        const row = r.kernel.get("fo_workorders", wo);
        expect(row?.["status"]).toBe("completed");
        expect(row?.["priority"]).toBe("critical"); // highest while in conflict
        expect(row?.["priorityConflict"]).toBe(true);
        expect(row?.["dueDay"]).toBe(addDays(TODAY, 5));
        expect(
          fieldOpsConflicts(r.kernel)
            .map((x) => x.kind)
            .sort(),
        ).toEqual(["passport location", "priority"]);
        expect(workOrderDetail(r.kernel, wo)?.progress).toEqual({ done: 3, total: 3 });
      }
      await waitFor(
        async () =>
          (await f.store.has(
            evidenceFor(f.kernel, { type: "workorder", id: wo })[0]?.["sha256"] as string,
          )) &&
          (await b.store.has(
            evidenceFor(b.kernel, { type: "workorder", id: wo })[0]?.["sha256"] as string,
          )),
        30_000,
        "evidence files",
      );
      for (const r of [f, b]) {
        for (const ev of [
          ...evidenceFor(r.kernel, { type: "workorder", id: wo }),
          ...evidenceFor(r.kernel, { type: "inspection", id: insp }),
        ]) {
          await waitFor(
            async () => (await evidenceFileState(r.store, ev)).state === "verified",
            30_000,
            `file ${ev.id} on ${r.name}`,
          );
        }
      }
      await waitFor(
        async () => {
          const st = await evidenceFileState(
            c.store,
            evidenceFor(c.kernel, { type: "workorder", id: wo })[0] ?? ({} as never),
          );
          return st.state === "verified" && st.sharedWith >= 1;
        },
        30_000,
        "acknowledged by a peer",
      );

      // ---- resolve conflicts with every candidate in view
      await b.run({ op: "workorder.priority", workOrderId: wo, priority: "critical" });
      await b.run({
        op: "passport.update",
        assetId: pump,
        field: "location",
        value: "Hall B, bay 3",
      });
      await sync("conflicts resolved");
      expect(fieldOpsConflicts(f.kernel)).toEqual([]);

      // ---- concurrent approval (b) and rejection (f): the rejection prevails everywhere
      partitionAll(net);
      await b.run({
        op: "workorder.decide",
        workOrderId: wo,
        decision: "approve",
        note: "looks good",
      });
      await f.run({
        op: "workorder.decide",
        workOrderId: wo,
        decision: "reject",
        note: "pressure test record missing",
      });
      net.healAll();
      await sync("concurrent decisions");
      for (const r of all) {
        const row = r.kernel.get("fo_workorders", wo);
        expect(row?.["status"]).toBe("in_progress");
        expect(row?.["approvalConflict"]).toBe(true);
      }

      // ---- redo, approve with separation of duties, close
      await c.run({
        op: "workorder.transition",
        workOrderId: wo,
        to: "completed",
        note: "pressure test record attached",
      });
      await sync("re-completed");
      await b.run({ op: "workorder.decide", workOrderId: wo, decision: "approve" });
      await sync("approved");
      await f.run({ op: "workorder.transition", workOrderId: wo, to: "closed" });
      await c.run({ op: "incident.transition", incidentId: incident, to: "mitigating" });
      await sync("closed");
      await b.run({ op: "incident.transition", incidentId: incident, to: "resolved" });
      await c.run({
        op: "asset.setStatus",
        assetId: pump,
        status: "out_of_service",
        reason: "awaiting restart check",
      });
      await sync("incident resolved");
      await b.run({
        op: "asset.setStatus",
        assetId: pump,
        status: "operational",
        reason: "restarted, no leak",
      });

      // ---- handover
      const ho = await c.run({
        op: "handover.submit",
        shiftDay: TODAY,
        shift: "day",
        siteId: "site-north",
        toTeamId: team,
        summary: "Pump 7 back in service. Watch gland temperature.",
        openItems: [{ type: "incident", id: incident }],
      });
      await rejectsWith(
        c.run({ op: "handover.acknowledge", handoverId: ho }),
        "PreconditionFailed",
      );
      await sync("handover");
      await b.run({ op: "handover.acknowledge", handoverId: ho, note: "read" });
      await sync("final");

      // ---- final state, recurring schedule, calendar
      for (const r of all) {
        expect(r.kernel.get("fo_workorders", wo)?.["status"]).toBe("closed");
        expect(r.kernel.get("rm_assets", pump)?.["status"]).toBe("operational");
        expect(r.kernel.get("fo_handovers", ho)?.["acknowledged"]).toBe(true);
        expect(r.kernel.status().quarantined).toBe(0);
      }
      expect(dueInspections(f.kernel, TODAY, 40)).toMatchObject([
        { assetId: pump, status: "upcoming", nextDue: addDays(TODAY, 30), lastClosedDay: TODAY },
      ]);
      const cal = calendar(f.kernel, TODAY, addDays(TODAY, 40), TODAY);
      expect(cal.map((e) => `${String(e.day)} ${e.kind}`)).toEqual(
        expect.arrayContaining([
          `${String(TODAY)} inspection`,
          `${String(TODAY)} handover`,
          `${String(addDays(TODAY, 1))} task`,
          `${String(addDays(TODAY, 5))} workorder`,
          `${String(addDays(TODAY, 30))} recurring`,
        ]),
      );
      expect(dashboard(f.kernel, TODAY)).toMatchObject({
        assets: 1,
        assetsDown: 0,
        openWorkOrders: 0,
        openIncidents: 1,
      });

      // ---- TrustVault: verified history and an evidence pack that verifies offline
      const hist = activity(f.kernel, { type: "workorder", id: wo });
      expect(hist.ok).toBe(true);
      expect(hist.entries.map((e) => e.type)).toEqual(
        expect.arrayContaining([
          "workorder.created",
          "task.created",
          "task.status.changed",
          "evidence.attached",
          "comment.added",
          "workorder.approval.decided",
        ]),
      );
      expect(hist.entries.every((e) => e.signature === "verified" && !e.unsynced)).toBe(true);
      const pack = await exportEvidencePack({
        kernel: f.kernel,
        signer: f.signer,
        actor: f.actor,
        anchors: anchors(),
        target: { type: "workorder", id: wo },
      });
      const hash = pack.files[0]?.sha256 ?? "";
      const files = { [hash]: (await f.store.get(hash)) ?? new Uint8Array() };
      expect(verifyEvidencePack(JSON.parse(JSON.stringify(pack)) as typeof pack, files)).toEqual({
        ok: true,
        problems: [],
      });
      const tampered = (files[hash] ?? new Uint8Array()).slice();
      tampered[0] = (tampered[0] ?? 0) ^ 1;
      expect(verifyEvidencePack(pack, { [hash]: tampered }).ok).toBe(false);

      // ---- restart from persistence reproduces the same state
      for (const l of links) l.stop();
      for (const r of all) r.node.close();
      const reopened = await openKernel(c.persistence, c.signer, c.actor);
      expect(reopened.stateHash()).toBe(f.kernel.stateHash());
      expect(reopened.get("fo_workorders", wo)?.["status"]).toBe("closed");
    } finally {
      for (const l of links) l.stop();
      for (const r of all) r.node.close();
    }
  });

  it("refuses commands with invalid input and reports typed errors", async () => {
    const f = await founder([]);
    await expect(
      f.run({
        op: "workorder.create",
        title: "",
        priority: "high",
        assetId: null,
        dueDay: null,
        requiresApproval: false,
      }),
    ).rejects.toBeInstanceOf(FieldOpsError);
    await rejectsWith(
      f.run({
        op: "workorder.create",
        title: "No site",
        priority: "high",
        assetId: null,
        dueDay: null,
        requiresApproval: false,
      }),
      "PreconditionFailed",
    );
    await rejectsWith(
      f.run({
        op: "workorder.create",
        title: "Bad day",
        priority: "high",
        assetId: null,
        siteId: "site-north",
        dueDay: 20261341,
        requiresApproval: false,
      }),
      "ValidationError",
    );
    await rejectsWith(
      f.run({ op: "inspection.schedule", assetId: "missing", templateId: null, dueDay: null }),
      "NotFound",
    );
    await rejectsWith(
      f.run({
        op: "evidence.attach",
        target: { type: "asset", id: "missing" },
        bytes: new Uint8Array([1]),
        name: "x",
        mime: "image/png",
      }),
      "NotFound",
    );
    const wo = await f.run({
      op: "workorder.create",
      title: "Paint railings",
      priority: "low",
      assetId: null,
      siteId: "site-north",
      dueDay: null,
      requiresApproval: false,
    });
    await rejectsWith(
      f.run({ op: "workorder.transition", workOrderId: wo, to: "completed" }),
      "PreconditionFailed",
    );
    await f.run({ op: "workorder.transition", workOrderId: wo, to: "in_progress" });
    await f.run({ op: "workorder.transition", workOrderId: wo, to: "completed" });
    await f.run({ op: "workorder.transition", workOrderId: wo, to: "closed" }); // no approval required
    expect(f.kernel.get("fo_workorders", wo)?.["status"]).toBe("closed");
    await rejectsWith(
      f.run({ op: "workorder.assign", workOrderId: wo, assignee: "olga", teamId: null }),
      "PreconditionFailed",
    );
    f.node.close();
  });
});
