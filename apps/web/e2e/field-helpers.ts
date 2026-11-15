/** Shared helpers for field-node journeys (independent Chromium contexts on /field). */
import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

export interface Peer {
  context: BrowserContext;
  page: Page;
}

export async function peer(browser: Browser): Promise<Peer> {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  return { context, page };
}

export async function found(page: Page, name: string, person: string): Promise<string> {
  await page.goto("/field");
  const form = page.locator("form").filter({ hasText: "Create offline workspace" });
  await form.getByLabel("Workspace name").fill(name);
  await form.getByLabel("Your name").fill(person);
  await form.getByRole("button", { name: "Create offline workspace" }).click();
  await expect(page).toHaveURL(/\/field\/ws-/);
  await expect(page.getByTestId("field-ws-name")).toHaveText(name);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

export async function tab(page: Page, name: string): Promise<void> {
  await page.getByRole("navigation", { name: "Field node" }).getByRole("button", { name }).click();
}

export async function section(page: Page, name: string): Promise<void> {
  await tab(page, "Operations");
  await page
    .getByRole("navigation", { name: "FieldOps sections" })
    .getByRole("button", { name, exact: true })
    .click();
}

export function panel(page: Page): Locator {
  return page.getByTestId("record-panel");
}

async function admit(admin: Page, pairing: string, role: string): Promise<string> {
  await tab(admin, "Members");
  await admin.getByTestId("admit-code").fill(pairing);
  await admin.getByTestId("admit-role").selectOption(role);
  await admin.getByRole("button", { name: "Admit and create invite" }).click();
  await expect(admin.getByTestId("invite-text")).toContainText("GRINV1.");
  return (await admin.getByTestId("invite-text").textContent()) ?? "";
}

export async function join(page: Page, person: string, admin: Page, role: string): Promise<void> {
  await page.goto("/field");
  const card = page.locator("section").filter({ hasText: "Join a workspace" });
  await card.getByLabel("Your name").fill(person);
  await card.getByRole("button", { name: "Show my pairing code" }).click();
  const pairing = (await page.getByTestId("pairing-code").textContent()) ?? "";
  const invite = await admit(admin, pairing, role);
  await page.getByTestId("invite-input").fill(invite);
  await card.getByRole("button", { name: "Join with invite" }).click();
  await expect(page).toHaveURL(/\/field\/ws-/);
}

/** Manual WebRTC pairing: offer code from `a`, answer code from `b`, both pasted by "hand". */
export async function pairWebRtc(a: Page, b: Page): Promise<void> {
  await tab(a, "Transports");
  await tab(b, "Transports");
  await a.getByRole("button", { name: "Create offer code" }).click();
  const offer = (await a.getByTestId("rtc-offer").textContent()) ?? "";
  await b.getByTestId("rtc-offer-input").fill(offer);
  await b.getByRole("button", { name: "Create answer code" }).click();
  const answer = (await b.getByTestId("rtc-answer").textContent()) ?? "";
  await a.getByTestId("rtc-answer-input").fill(answer);
  await a
    .locator("section")
    .filter({ hasText: "Direct peer (WebRTC data channel)" })
    .getByRole("button", { name: "Connect", exact: true })
    .click();
}

export async function liveConnections(page: Page, n: number): Promise<void> {
  await expect(page.getByTestId("connection-summary")).toContainText(
    `${String(n)} live connections`,
    { timeout: 30_000 },
  );
}

/**
 * Chromium's offline emulation also blocks WebRTC (design review C-27). For live links, emulation is lifted
 * and every request to a host other than 127.0.0.1 is aborted, so no internet path exists.
 */
export async function localOnly(p: Peer): Promise<void> {
  await p.context.setOffline(false);
  await p.context.route(
    (url) => url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  );
}
