import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import {
  found,
  join,
  liveConnections,
  localOnly,
  pairWebRtc,
  panel,
  peer,
  section,
  tab,
} from "./field-helpers";

/**
 * FieldOps journey in two isolated browsers with no internet path: asset + QR label, checklist template,
 * recurring inspection, work order assigned to a field technician who identifies the asset by its QR label,
 * works offline (answers, photo evidence, completion) while the supervisor edits concurrently, reconnects
 * over WebRTC on the loopback interface, and the supervisor sees the merged record and the file, then
 * approves (separation of duties enforced) and verifies the signed history.
 */
test("FieldOps: asset to approved work order with offline field work and deferred evidence", async ({
  browser,
}, info) => {
  test.setTimeout(420_000);
  const a = await peer(browser); // Ana, owner/supervisor
  const b = await peer(browser); // Ben, field technician
  for (const p of [a, b]) await localOnly(p);
  await found(a.page, "Harbor works", "Ana");
  await join(b.page, "Ben", a.page, "field");

  // ---- supervisor: asset, passport, QR label
  await section(a.page, "Assets");
  await a.page.getByTestId("asset-name").fill("Pump 7");
  const registerForm = a.page.locator("form").filter({ has: a.page.getByTestId("asset-name") });
  await registerForm.getByLabel("Kind").fill("pump");
  await registerForm.getByRole("button", { name: "Register", exact: true }).click();
  await a.page
    .getByTestId("asset-Pump 7")
    .getByRole("button", { name: "Pump 7", exact: true })
    .click();
  const pa = panel(a.page);
  await expect(pa.getByTestId("record-title")).toContainText("Asset: Pump 7");
  await pa.getByTestId("passport-serial").fill("KSB-77-0012");
  await pa.getByRole("button", { name: "Save passport" }).click();
  await expect(a.page.getByTestId("asset-Pump 7")).toContainText("KSB-77-0012");
  const label = info.outputPath("pump7-label.png");
  await pa.getByTestId("asset-label").screenshot({ path: label });

  // ---- checklist template with recurrence; the due list offers the first inspection
  await section(a.page, "Inspections");
  await a.page.getByTestId("tpl-name").fill("Pump weekly");
  await a.page.getByTestId("tpl-kind").fill("pump");
  await a.page.getByTestId("tpl-every").fill("7");
  await a.page.getByLabel("Item 1 label").fill("Seal dry");
  await a.page.getByRole("button", { name: "Add item" }).click();
  await a.page.getByLabel("Item 2 label").fill("Pressure (bar)");
  await a.page.getByLabel("Item 2 kind").selectOption("number");
  await a.page.getByLabel("Item 2 maximum").fill("16");
  await a.page.getByRole("button", { name: "Save template" }).click();
  const due = a.page.getByTestId("due-list");
  await expect(due).toContainText("Pump weekly");
  await expect(due).toContainText("never inspected");
  await due.getByRole("button", { name: "Schedule" }).click();
  await expect(pa.getByTestId("record-title")).toContainText("Inspection: Pump weekly");

  // ---- work order assigned to Ben
  await section(a.page, "Work orders");
  await a.page.getByTestId("wo-title").fill("Replace mechanical seal");
  await a.page.getByTestId("wo-priority").selectOption("high");
  await a.page.getByTestId("wo-asset").selectOption({ label: "Pump 7" });
  await a.page.getByRole("button", { name: "Create work order" }).click();
  await expect(pa.getByTestId("record-title")).toContainText("Work order: Replace mechanical seal");
  await pa.getByTestId("wo-assignee").selectOption("ben");
  await pa.getByRole("button", { name: "Save planning" }).click();
  await expect(pa).toContainText("Status log");

  // ---- live link; Ben sees his work and identifies the pump by its QR label (image decode)
  await pairWebRtc(a.page, b.page);
  await liveConnections(b.page, 1);
  await section(b.page, "Today");
  await expect(b.page.getByTestId("my-work")).toContainText("Replace mechanical seal", {
    timeout: 30_000,
  });
  await section(b.page, "Assets");
  await b.page.getByTestId("asset-qr-image").setInputFiles(label);
  const pb = panel(b.page);
  await expect(pb.getByTestId("record-title")).toContainText("Asset: Pump 7");
  await expect(pb.getByTestId("passport-serial")).toHaveValue("KSB-77-0012");

  // ---- Ben goes offline: no live link and no network at all
  await tab(b.page, "Sync status");
  await b.page.getByTestId("session").getByRole("button", { name: "Disconnect" }).click();
  await liveConnections(b.page, 0);
  await liveConnections(a.page, 0);
  await b.context.setOffline(true);
  expect(await b.page.evaluate(() => navigator.onLine)).toBe(false);

  // checklist
  await section(b.page, "Inspections");
  await b.page
    .getByTestId("inspection-list")
    .getByRole("button", { name: "Pump weekly: Pump 7" })
    .click();
  await pb.getByTestId("check-item-1").getByRole("button", { name: "No", exact: true }).click();
  await expect(pb.getByTestId("check-item-1").getByTestId("answer-value")).toHaveText("no");
  await pb.getByLabel("Pressure (bar) answer").fill("17");
  await pb.getByTestId("check-item-2").getByRole("button", { name: "Save" }).click();
  await expect(pb.getByRole("alert")).toContainText("above maximum 16");
  await pb.getByLabel("Pressure (bar) answer").fill("9");
  await pb.getByTestId("check-item-2").getByRole("button", { name: "Save" }).click();
  await expect(pb.getByTestId("check-item-2").getByTestId("answer-value")).toHaveText("9");

  // work order: photo evidence, start, complete; approving own work is refused
  await section(b.page, "Work orders");
  await b.page
    .getByTestId("workorder-list")
    .getByRole("button", { name: "Replace mechanical seal" })
    .click();
  await expect(pb.getByTestId("record-title")).toContainText("Work order: Replace mechanical seal");
  await pb
    .getByTestId("evidence-file")
    .setInputFiles({ name: "new-seal.png", mimeType: "image/png", buffer: readFileSync(label) });
  await expect(pb.getByTestId("evidence-item")).toHaveAttribute("data-file-state", "verified");
  await pb.getByTestId("comment-input").fill("Seal faces scored, replaced.");
  await pb.getByRole("button", { name: "Comment", exact: true }).click();
  await pb.getByRole("button", { name: "Start work" }).click();
  await pb.getByRole("button", { name: "Mark completed" }).click();
  await expect(pb.getByRole("button", { name: "Approve" })).toBeVisible();
  await pb.getByRole("button", { name: "Approve" }).click();
  await expect(pb.getByRole("alert")).toContainText("Separation of duties");
  await expect(pb.getByTestId("record-title")).toContainText("not yet shared");
  await section(b.page, "Today");
  await expect(b.page.getByTestId("sync-banner")).toContainText("Offline");
  await expect(b.page.getByTestId("unsynced-summary")).toContainText("not yet confirmed");

  // ---- meanwhile the supervisor raises the priority (concurrent with Ben's offline work). Her open record
  // survived the detour through the Transports tab.
  await tab(a.page, "Operations");
  await expect(pa.getByTestId("record-title")).toContainText("Replace mechanical seal");
  await pa.getByLabel("Priority").selectOption("critical");
  await pa.getByRole("button", { name: "Save planning" }).click();
  await expect(a.page.getByTestId("connection-summary")).toContainText("local changes");

  // ---- reconnect over WebRTC on the loopback interface: records merge, then the photo follows
  await localOnly(b);
  await pairWebRtc(a.page, b.page);
  await liveConnections(a.page, 1);
  await section(a.page, "Work orders");
  await a.page
    .getByTestId("workorder-list")
    .getByRole("button", { name: "Replace mechanical seal" })
    .click();
  await expect(pa.getByRole("button", { name: "Approve" })).toBeVisible({ timeout: 30_000 });
  await expect(pa).toContainText("Seal faces scored, replaced.");
  await expect(pa.getByTestId("evidence-item")).toHaveAttribute("data-file-state", "verified", {
    timeout: 60_000,
  });
  await expect(a.page.getByTestId("workorder-list")).toContainText("critical");

  // ---- approval by a different person; both sides converge on "approved"
  await pa.getByTestId("wo-note").fill("Checked photo and pressure reading");
  await pa.getByRole("button", { name: "Approve" }).click();
  await expect(pa.getByTestId("record-panel-status")).toHaveText("approved");
  await section(b.page, "Work orders");
  await b.page.getByTestId("wo-filter-status").selectOption("approved");
  await expect(b.page.getByTestId("workorder-list")).toContainText("Replace mechanical seal", {
    timeout: 30_000,
  });
  await section(b.page, "Today");
  await expect(b.page.getByTestId("unsynced-summary")).toContainText(
    "All local changes are confirmed",
    { timeout: 30_000 },
  );

  // ---- the supervisor checks the signed history and exports an evidence pack
  await pa.getByRole("button", { name: "Show verified history" }).click();
  await expect(pa.getByTestId("history-verdict")).toContainText("events verified");
  await expect(pa.getByTestId("history")).toContainText("approved");
  await expect(pa.getByTestId("history")).toContainText("attached new-seal.png");
  const download = a.page.waitForEvent("download");
  await pa.getByRole("button", { name: "Export evidence pack" }).click();
  await download;
  await expect(pa.getByTestId("pack-note")).toContainText("it verifies offline");

  await a.context.close();
  await b.context.close();
});

test.describe("phone viewport", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("every FieldOps section fits a phone screen without horizontal scrolling", async ({
    page,
  }) => {
    await found(page, "Phone check", "Pia");
    await section(page, "Assets");
    await page.getByTestId("asset-name").fill("Compressor 2");
    await page
      .locator("form")
      .filter({ has: page.getByTestId("asset-name") })
      .getByRole("button", { name: "Register", exact: true })
      .click();
    await page
      .getByTestId("asset-Compressor 2")
      .getByRole("button", { name: "Compressor 2", exact: true })
      .click();
    await expect(panel(page).getByTestId("asset-label")).toBeVisible();
    for (const name of [
      "Today",
      "Assets",
      "Work orders",
      "Tasks",
      "Inspections",
      "Incidents",
      "Handovers",
      "Calendar",
      "Teams",
    ]) {
      await section(page, name);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow in ${name}`).toBeLessThanOrEqual(1);
    }
  });
});
