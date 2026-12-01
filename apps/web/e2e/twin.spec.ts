import { expect, test } from "@playwright/test";
import { clockText, createTwin, noInternet, project } from "./twin-helpers";

/**
 * TwinForge journey on a local-first workspace with no internet path: demo warehouse, 3D selection by a real
 * canvas click, inspection, SIMULATED labelling, heatmap and dependency layers, a fault scenario that raises
 * alerts and a human-approved work-order proposal, historical reconstruction, 2D fallback, layout editing,
 * and persistence across reload. Nothing here talks to physical equipment.
 */
test("TwinForge: simulated warehouse from 3D selection to approved work order, history, editor and offline", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  let currentStep = "setup";
  page.on("pageerror", (e) => {
    pageErrors.push(e.message);
    console.log(`[pageerror during "${currentStep}"] ${e.message}\n${e.stack ?? ""}`);
  });
  const origStep = test.step.bind(test);
  const step = <T>(name: string, body: () => Promise<T>): Promise<T> =>
    origStep(name, () => {
      currentStep = name;
      return body();
    });
  await noInternet(page);

  const ws = await step("create workspace and load the demo twin", () => createTwin(page));

  await step("honest status: SIMULATED everywhere, no real machinery", async () => {
    const banner = page.getByTestId("simulated-banner");
    await expect(banner).toContainText("SIMULATED");
    await expect(banner).toContainText("No physical equipment is connected");
    await expect(page.getByTestId("twin-viewport")).toHaveAttribute("data-mode", "3d");
    // Evidence: what the 3D view actually rendered (headless Chromium, software GL).
    await expect(page.getByTestId("twin-canvas").or(page.locator("canvas")).first()).toBeVisible();
    await page.waitForTimeout(1500);
    await page
      .getByTestId("twin-viewport")
      // Dated by the run (UTC) so a re-run never overwrites earlier evidence.
      .screenshot({
        path: `../../docs/test-reports/${new Date().toISOString().slice(0, 10)}-twinforge-3d-overview.png`,
      });
  });

  await step("telemetry advances on the twin clock", async () => {
    const t0 = await clockText(page);
    await expect.poll(() => clockText(page), { timeout: 15_000 }).not.toBe(t0);
  });

  await step("select a conveyor by clicking the 3D canvas", async () => {
    const p = await project(page, "cv-03");
    expect(p.visible).toBe(true);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByTestId("inspector-title")).toContainText("CV-03");
    await expect(page.getByTestId("scene-selection-label")).toContainText("CV-03");
    await expect(page.getByTestId("impact-summary")).toBeVisible();
  });

  await step("inspect a drive: SIMULATED badge, live readings, chart", async () => {
    await page.getByTestId("tab-entities").click();
    await page.getByRole("button", { name: /^Select DR-02/ }).click();
    await expect(page.getByTestId("inspector-title")).toContainText("DR-02");
    await expect(page.getByTestId("badge-simulated")).toBeVisible();
    await expect(page.getByTestId("telemetry-chart")).toBeVisible();
    const reading = page.locator('[data-testid^="reading-"]').first();
    const before = await reading.textContent();
    await expect.poll(async () => reading.textContent(), { timeout: 20_000 }).not.toBe(before);
  });

  await step("heatmap and dependency layers", async () => {
    await page.getByTestId("layer-heatmap").check();
    const viewport = page.getByTestId("twin-viewport");
    await expect(viewport).toContainText("IDW from");
    await expect(viewport).toContainText("SIMULATED");
    await page.getByTestId("layer-heatmap").uncheck();
    await expect(page.getByTestId("layer-dependencies")).toBeChecked();
  });

  await step("inject a recoverable failure; alerts and a proposal appear", async () => {
    await page.getByTestId("tab-scenarios").click();
    await page.getByTestId("scenario-type").selectOption("recoverable_failure");
    await page.getByTestId("scenario-target").selectOption("mcc-a");
    await page.getByTestId("sim-speed").selectOption("60");
    await page.getByTestId("scenario-run").click();
    await expect(page.getByTestId("scenario-list")).toContainText("mcc-a".toUpperCase());
    await page.getByTestId("tab-alerts").click();
    await expect(page.getByTestId("trigger-approve")).toBeVisible({ timeout: 240_000 });
    await expect(page.getByTestId("alert-list")).toContainText("SIMULATED");
    await expect(page.getByTestId("trigger-list")).toContainText("human approval required");
  });

  await step("a human approves; the keyed outbox creates one work order", async () => {
    await page.getByTestId("sim-speed").selectOption("1");
    await page.getByTestId("trigger-approve").first().click();
    await expect(page.getByTestId("trigger-effect")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("trigger-effect")).toHaveCount(1);
  });

  await step("historical reconstruction is read-only and reversible", async () => {
    const slider = page.getByTestId("timeline-slider");
    const range = await slider.evaluate((el) => {
      const i = el as HTMLInputElement;
      return { min: Number(i.min), max: Number(i.max) };
    });
    await slider.fill(String(Math.round(range.min + (range.max - range.min) * 0.2)));
    await expect(page.getByTestId("historical-banner")).toContainText("Read-only: no effects run");
    await expect(page.getByTestId("edit-toggle")).toBeDisabled();
    await page.getByTestId("timeline-live").click();
    await expect(page.getByTestId("historical-banner")).toHaveCount(0);
  });

  await step("2D fallback keeps selection and inspection", async () => {
    await page.getByTestId("view-2d").click();
    await expect(page.getByTestId("twin-plan")).toBeVisible();
    await page.locator('[data-entity="hvac-01"]').first().dispatchEvent("pointerdown");
    await expect(page.getByTestId("inspector-title")).toContainText("HVAC-01");
  });

  await step("editor: drag in the plan moves the entity; relationship is added", async () => {
    await page.getByTestId("edit-toggle").check();
    const circle = page.locator('[data-entity="pal-01"] circle').first();
    const box = await circle.boundingBox();
    if (!box) throw new Error("pal-01 not drawn");
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const title = page.getByTestId("inspector-title");
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 40, cy + 20, { steps: 6 });
    await page.mouse.up();
    await expect(title).toContainText("PAL-01");
    await expect(page.getByTestId("entity-history")).toContainText(/plac|mov/i, {
      timeout: 15_000,
    });
    await page.getByTestId("rel-type").selectOption("monitors");
    await page.getByTestId("rel-target").selectOption({ index: 1 });
    await page.getByTestId("rel-add").click();
    await expect(page.getByTestId("entity-editor")).toBeVisible();
    await page.getByTestId("edit-toggle").uncheck();
  });

  await step("back to 3D: the scene resumes with the selection", async () => {
    await expect(page.getByTestId("view-3d")).toBeEnabled();
    await page.getByTestId("view-3d").click();
    await expect(page.getByTestId("twin-viewport")).toHaveAttribute("data-mode", "3d");
    await expect(page.getByTestId("scene-selection-label")).toContainText("PAL-01");
  });

  await step("3D editor: dragging the gizmo's floor-plane handle moves the entity", async () => {
    await page.getByTestId("edit-toggle").check();
    const coords = () =>
      page
        .getByTestId("inspector")
        .locator("p")
        .filter({ hasText: /\(-?\d+\.\d, -?\d+\.\d\) m/ })
        .first()
        .textContent();
    const before = await coords();
    await expect
      .poll(() => page.evaluate(() => window.__twinGizmoXZ?.() ?? null), { timeout: 30_000 })
      .not.toBeNull();
    const h = await page.evaluate(() => window.__twinGizmoXZ?.() ?? null);
    if (!h) throw new Error("gizmo handle not available");
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await page.mouse.move(h.x - 30, h.y + 15, { steps: 8 });
    await page.mouse.move(h.x - 60, h.y + 30, { steps: 8 });
    await page.mouse.up();
    // The drop is a typed entity.place command: a new signed event, new coordinates in the inspector.
    await expect.poll(coords, { timeout: 15_000 }).not.toBe(before);
    await page.getByTestId("edit-toggle").uncheck();
  });

  let scenarioCount = 0;

  await step("offline: the twin keeps simulating and recording with no network path", async () => {
    await page.getByTestId("tab-scenarios").click();
    const before = await page.getByTestId("scenario-list").locator("li").count();
    await page.getByTestId("scenario-type").selectOption("overheat");
    await page.getByTestId("scenario-target").selectOption({ index: 0 });
    await page.getByTestId("scenario-run").click();
    await expect(page.getByTestId("scenario-list").locator("li")).toHaveCount(before + 1);
    scenarioCount = before + 1;
    const t0 = await clockText(page);
    await expect.poll(() => clockText(page), { timeout: 15_000 }).not.toBe(t0);
  });

  await step("reload: ledger and telemetry persist", async () => {
    await page.reload();
    await expect(page.getByTestId("twin-viewport")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("tab-scenarios").click();
    await expect(page.getByTestId("scenario-list").locator("li")).toHaveCount(scenarioCount);
    await page.getByTestId("tab-alerts").click();
    await expect(page.getByTestId("trigger-effect")).toHaveCount(1);
    expect(page.url()).toContain(ws);
  });

  expect(pageErrors).toEqual([]);
});

test("TwinForge: 2D plan is used when WebGL is unavailable", async ({ page }) => {
  await noInternet(page);
  const ws = await createTwin(page, "Fallback DC");
  await page.goto(`/twin/${ws}?nowebgl`);
  await expect(page.getByTestId("twin-viewport")).toHaveAttribute("data-mode", "2d", {
    timeout: 60_000,
  });
  await expect(page.getByTestId("view-3d")).toBeDisabled();
  await expect(page.getByText("WebGL is not available in this browser")).toBeVisible();
  await page.getByTestId("tab-entities").click();
  await expect(page.getByTestId("entity-table")).toBeVisible();
  await page.getByRole("button", { name: /^Select RK-A1/ }).click();
  await expect(page.getByTestId("inspector-title")).toContainText("RK-A1");
  await expect(page.getByTestId("simulated-banner")).toContainText("SIMULATED");
});
