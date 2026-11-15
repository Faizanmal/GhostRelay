import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import { join as joinPath, resolve } from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * RelayNet in real browsers: independent Chromium contexts (separate IndexedDB, keys, storage) on /field.
 * The offline journey switches every context to offline mode before any sync and uses only WebRTC on the
 * loopback interface, encrypted bundle files and QR codes rendered and decoded from screenshots.
 */

interface Peer {
  context: BrowserContext;
  page: Page;
}

async function peer(browser: Browser): Promise<Peer> {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  return { context, page };
}

async function found(page: Page, name: string, person: string): Promise<string> {
  await page.goto("/field");
  const form = page.locator("form").filter({ hasText: "Create offline workspace" });
  await form.getByLabel("Workspace name").fill(name);
  await form.getByLabel("Your name").fill(person);
  await form.getByRole("button", { name: "Create offline workspace" }).click();
  await expect(page).toHaveURL(/\/field\/ws-/);
  await expect(page.getByTestId("field-ws-name")).toHaveText(name);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

async function tab(page: Page, name: string): Promise<void> {
  await page.getByRole("navigation", { name: "Field node" }).getByRole("button", { name }).click();
}

async function section(page: Page, name: string): Promise<void> {
  await tab(page, "Operations");
  await page
    .getByRole("navigation", { name: "FieldOps sections" })
    .getByRole("button", { name, exact: true })
    .click();
}

const SECTION = { task: "Tasks", incident: "Incidents", asset: "Assets" } as const;
const LIST_SECTION = {
  "task-list": "Tasks",
  "incident-list": "Incidents",
  "asset-list": "Assets",
} as const;

async function admit(admin: Page, pairing: string, role: string): Promise<string> {
  await tab(admin, "Members");
  await admin.getByTestId("admit-code").fill(pairing);
  await admin.getByTestId("admit-role").selectOption(role);
  const previous = (await admin.getByTestId("invite-text").count())
    ? await admin.getByTestId("invite-text").textContent()
    : null;
  await admin.getByRole("button", { name: "Admit and create invite" }).click();
  await expect
    .poll(async () =>
      (await admin.getByTestId("invite-text").count())
        ? await admin.getByTestId("invite-text").textContent()
        : null,
    )
    .not.toBe(previous);
  const invite = (await admin.getByTestId("invite-text").textContent()) ?? "";
  expect(invite).toMatch(/^GRINV1\./);
  return invite;
}

async function join(page: Page, person: string, admin: Page, role: string): Promise<void> {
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

async function create(
  page: Page,
  kind: "task" | "incident" | "asset",
  text: string,
): Promise<void> {
  await section(page, SECTION[kind]);
  const testId =
    kind === "task" ? "task-title" : kind === "incident" ? "incident-title" : "asset-name";
  await page.getByTestId(testId).fill(text);
  await page
    .getByRole("button", {
      name: kind === "task" ? "Create task" : kind === "incident" ? "Declare" : "Register",
      exact: true,
    })
    .click();
}

async function sees(
  page: Page,
  list: "task-list" | "incident-list" | "asset-list",
  text: string,
): Promise<void> {
  await section(page, LIST_SECTION[list]);
  await expect(page.getByTestId(list)).toContainText(text, { timeout: 30_000 });
}

/** Manual WebRTC pairing: offer code from `a`, answer code from `b`, both pasted by "hand". */
async function pairWebRtc(a: Page, b: Page): Promise<void> {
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

async function liveConnections(page: Page, n: number): Promise<void> {
  await expect(page.getByTestId("connection-summary")).toContainText(
    `${String(n)} live connections`,
    { timeout: 30_000 },
  );
}

test("offline sync between three isolated browsers: bundle file, animated QR, WebRTC multi-hop, conflict", async ({
  browser,
}, info) => {
  test.setTimeout(300_000);
  const [a, b, c] = [await peer(browser), await peer(browser), await peer(browser)];
  await found(a.page, "Depot ops", "Ana");
  await join(b.page, "Ben", a.page, "operator");
  await join(c.page, "Cai", a.page, "field");

  // From here on, no browser has a network connection (Playwright offline emulation).
  for (const p of [a, b, c]) await p.context.setOffline(true);
  expect(await a.page.evaluate(() => navigator.onLine)).toBe(false);

  // 1. Encrypted bundle file, C -> A, with a corrupted copy rejected first.
  await create(c.page, "incident", "Flooded basement");
  await tab(c.page, "Transports");
  const downloadPromise = c.page.waitForEvent("download");
  await c.page.getByRole("button", { name: "Export bundle file" }).click();
  const download = await downloadPromise;
  const good = info.outputPath("c.grbundle");
  await download.saveAs(good);
  const key = (await c.page.getByTestId("bundle-key").textContent()) ?? "";
  const bytes = readFileSync(good);
  const corrupted = Buffer.from(bytes);
  corrupted[Math.floor(corrupted.length / 2)] =
    (corrupted[Math.floor(corrupted.length / 2)] ?? 0) ^ 0x40;
  const bad = info.outputPath("corrupted.grbundle");
  writeFileSync(bad, corrupted);
  await tab(a.page, "Transports");
  await a.page.getByTestId("bundle-key-input").fill(key);
  await a.page.getByTestId("bundle-file").setInputFiles(bad);
  await expect(a.page.getByText("Ready: file corrupted.grbundle")).toBeVisible();
  await a.page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    a.page.getByText("wrong key, or the bundle was corrupted or modified"),
  ).toBeVisible();
  await a.page.getByTestId("bundle-file").setInputFiles(good);
  await expect(a.page.getByText("Ready: file c.grbundle")).toBeVisible();
  await a.page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(a.page.getByTestId("import-result")).toContainText("Imported");
  await sees(a.page, "incident-list", "Flooded basement");

  // 2. Animated QR, A -> B: frames are rendered on A's screen, captured as images, decoded on B.
  await create(a.page, "task", "Pump check");
  await tab(a.page, "Transports");
  await a.page.getByRole("button", { name: "Show as QR" }).click();
  const qrKey = (await a.page.getByTestId("bundle-key").textContent()) ?? "";
  await a.page.getByRole("button", { name: "Pause" }).click();
  const label = (await a.page.getByTestId("qr-frame-index").textContent()) ?? "";
  const total = Number(/of (\d+)/.exec(label)?.[1] ?? "0");
  expect(total).toBeGreaterThan(1);
  // Capture one full cycle starting wherever the animation was paused.
  const shots: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < total; i++) {
    const current = (await a.page.getByTestId("qr-frame-index").textContent()) ?? "";
    seen.add(current);
    const path = info.outputPath(`qr-${String(i)}.png`);
    await a.page.getByTestId("qr-frame").screenshot({ path });
    shots.push(path);
    await a.page.getByRole("button", { name: "Next frame" }).click();
    await expect(a.page.getByTestId("qr-frame-index")).not.toHaveText(current);
  }
  expect(seen.size).toBe(total);
  await tab(b.page, "Transports");
  await b.page.getByTestId("bundle-key-input").fill(qrKey);
  await b.page.getByTestId("qr-images").setInputFiles([...shots].reverse()); // any order
  await expect(b.page.getByTestId("qr-progress")).toContainText(
    `Received ${String(total)} of ${String(total)} frames`,
    { timeout: 30_000 },
  );
  await b.page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(b.page.getByTestId("import-result")).toContainText("Imported");
  await sees(b.page, "task-list", "Pump check");
  await sees(b.page, "incident-list", "Flooded basement"); // C's incident travelled C -> A (file) -> B (QR)

  // 3. Live WebRTC, A <-> B and B <-> C. Chromium's offline emulation also blocks WebRTC traffic (measured:
  // ICE fails even with raw host candidates), so for this step emulation is lifted and every request to a
  // host other than 127.0.0.1 is aborted instead. The offer must contain host candidates only (no STUN/TURN).
  for (const p of [a, b, c]) {
    await p.context.setOffline(false);
    await p.context.route(
      (url) => url.hostname !== "127.0.0.1",
      (route) => route.abort(),
    );
  }
  await tab(a.page, "Transports");
  await a.page.getByRole("button", { name: "Create offer code" }).click();
  const probe = (await a.page.getByTestId("rtc-offer").textContent()) ?? "";
  const sdp = (
    JSON.parse(gunzipSync(Buffer.from(probe.slice("GRRTC1.".length), "base64url")).toString()) as {
      sdp: string;
    }
  ).sdp;
  const candidates = sdp.match(/a=candidate:[^\r\n]+/g) ?? [];
  expect(candidates.length).toBeGreaterThan(0);
  expect(candidates.every((cand) => / typ host/.test(cand))).toBe(true);
  await a.page.reload(); // discard the probe offer
  await pairWebRtc(a.page, b.page);
  await liveConnections(a.page, 1);
  await pairWebRtc(b.page, c.page);
  await liveConnections(c.page, 1);
  await liveConnections(b.page, 2);
  await create(a.page, "task", "Generator test");
  await sees(c.page, "task-list", "Generator test");
  await sees(c.page, "task-list", "Pump check");

  // 4. Concurrent safety decisions during a partition become a visible conflict, not last-write-wins.
  await create(b.page, "asset", "Pump 7");
  await sees(c.page, "asset-list", "Pump 7");
  await sees(a.page, "asset-list", "Pump 7");
  await tab(c.page, "Sync status");
  await c.page.getByTestId("session").getByRole("button", { name: "Disconnect" }).click();
  await liveConnections(c.page, 0);
  await section(a.page, "Assets");
  await a.page.getByTestId("asset-Pump 7").getByRole("button", { name: "operational" }).click();
  await section(c.page, "Assets");
  await c.page.getByTestId("asset-Pump 7").getByRole("button", { name: "out of service" }).click();
  await pairWebRtc(b.page, c.page);
  await liveConnections(c.page, 1);
  for (const p of [a, b, c]) {
    await section(p.page, "Assets");
    await expect(p.page.getByTestId("asset-Pump 7")).toContainText("out_of_service", {
      timeout: 30_000,
    });
    await expect(p.page.getByTestId("asset-Pump 7")).toContainText("Conflicting status decisions");
  }

  // 5. Dashboard: connections, devices, transfers and conflicts as seen by B.
  await tab(b.page, "Sync status");
  const dash = b.page.getByTestId("sync-dashboard");
  await expect(dash.getByTestId("session")).toHaveCount(2);
  await expect(dash.getByTestId("peers")).toContainText("ana");
  await expect(dash.getByTestId("peers")).toContainText("cai");
  await expect(dash.getByTestId("transfers")).toContainText("qr import");
  await expect(dash.getByTestId("conflicts")).toContainText("asset status");
  await expect(dash.getByTestId("metric-waiting-for-deps")).toHaveText("0");
  for (const p of [a, b, c]) await p.context.close();
});

test("edge node over WebSocket: two browsers sync through a LAN node that survives a restart", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const a = await peer(browser);
  const c = await peer(browser);
  const ws = await found(a.page, "Edge site", "Ana");
  const anchor = (await a.page.getByTestId("device-id").getAttribute("data-device-id")) ?? "";
  const dataDir = mkdtempSync(joinPath(tmpdir(), "gr-e2e-edge-"));
  const bin = resolve(process.cwd(), "../../packages/relaynet/dist/edge-node.mjs");
  const port = 8790 + Math.floor(Math.random() * 100);
  let edge: ChildProcess | null = null;
  const start = () =>
    new Promise<{ deviceId: string; actor: string; url: string }>((ok, fail) => {
      edge = spawn(process.execPath, [bin], {
        env: {
          ...process.env,
          GR_EDGE_WORKSPACE: ws,
          GR_EDGE_ANCHORS: `${anchor}=ana`,
          GR_EDGE_DATA: dataDir,
          GR_EDGE_PORT: String(port),
        },
      });
      edge.stdout?.on("data", (d: Buffer) => {
        const line = d
          .toString()
          .split("\n")
          .find((l) => l.includes("edge_node_started"));
        if (line) ok(JSON.parse(line) as { deviceId: string; actor: string; url: string });
      });
      edge.on("exit", (code) => {
        fail(new Error(`edge node exited ${String(code)}`));
      });
    });
  try {
    const node = await start();
    // Admit the edge node (viewer: it relays, it cannot write).
    const pairing = `GRPAIR1.${Buffer.from(JSON.stringify({ dev: node.deviceId, actor: node.actor, label: "Edge node" })).toString("base64url")}`;
    await admit(a.page, pairing, "viewer");
    await join(c.page, "Cai", a.page, "field");
    for (const p of [a.page, c.page]) {
      await tab(p, "Transports");
      await p.getByTestId("ws-url").fill(node.url);
      await p
        .locator("section")
        .filter({ hasText: "Edge node (WebSocket on LAN)" })
        .getByRole("button", { name: "Connect" })
        .click();
      await liveConnections(p, 1);
    }
    await create(c.page, "incident", "Gate sensor offline");
    await sees(a.page, "incident-list", "Gate sensor offline");

    // Restart the edge node: browsers reconnect with backoff; history persisted in its log.
    (edge as ChildProcess | null)?.kill();
    await liveConnections(a.page, 0);
    await create(a.page, "task", "Reset gate controller");
    await start();
    await liveConnections(a.page, 1);
    await liveConnections(c.page, 1);
    await sees(c.page, "task-list", "Reset gate controller");
    const status = (await (await fetch(`http://127.0.0.1:${String(port)}/status`)).json()) as {
      self: { events: number };
    };
    expect(status.self.events).toBeGreaterThan(5);
  } finally {
    (edge as ChildProcess | null)?.kill();
    await a.context.close();
    await c.context.close();
  }
});
