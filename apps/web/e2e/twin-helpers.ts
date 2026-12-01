/** Shared helpers for TwinForge browser tests. All telemetry in these tests is SIMULATED. */
import { expect, type Page } from "@playwright/test";

export interface ProjectedPoint {
  x: number;
  y: number;
  visible: boolean;
}

/** Create a local workspace on /twin and load the demo warehouse (writes signed ledger events). */
export async function createTwin(page: Page, name = "North Harbor DC"): Promise<string> {
  await page.goto("/twin");
  await page.getByLabel("Workspace name").fill(name);
  await page.getByLabel("Your name").fill("Tess");
  await page.getByTestId("twin-create").click();
  await expect(page).toHaveURL(/\/twin\/ws-/);
  await expect(page.getByTestId("twin-ws-name")).toHaveText(name);
  await page.getByTestId("seed-demo").click();
  await expect(page.getByTestId("twin-viewport")).toBeVisible({ timeout: 300_000 });
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

/** Screen position of an entity's status beacon in the 3D view (hook exposed by the scene). */
export async function project(page: Page, id: string): Promise<ProjectedPoint> {
  await expect
    .poll(
      () =>
        page.evaluate(
          (i) =>
            (window as unknown as { __twinProject?: (x: string) => unknown }).__twinProject?.(i) ??
            null,
          id,
        ),
      { timeout: 60_000 },
    )
    .not.toBeNull();
  return page.evaluate(
    (i) => (window as unknown as { __twinProject: (x: string) => ProjectedPoint }).__twinProject(i),
    id,
  );
}

export async function clockText(page: Page): Promise<string> {
  return (await page.getByTestId("twin-clock").textContent()) ?? "";
}

/** Chromium offline emulation also blocks 127.0.0.1, so "no internet" is modelled by aborting other hosts. */
export async function noInternet(page: Page): Promise<void> {
  await page.context().route(
    (url) => url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  );
}
