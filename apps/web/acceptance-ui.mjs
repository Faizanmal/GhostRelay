/* eslint-disable no-console -- command-line audit script */
// Independent UI audit (2026-12-03). Run from apps/web: node acceptance-ui.mjs
// Visits routes at desktop and phone sizes, records HTTP status, console errors, horizontal overflow,
// missing h1, and axe-core serious/critical violations. Screenshots go to docs/test-reports/ui-audit/.
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const BASE = process.env.GR_WEB ?? "http://127.0.0.1:3200";
const require = createRequire(import.meta.url);
const axeSrc = readFileSync(
  require.resolve("axe-core/axe.min.js", {
    paths: [join(process.cwd(), "../../node_modules/.pnpm/axe-core@4.14.0/node_modules")],
  }),
  "utf8",
);
const out = join(process.cwd(), "../../docs/test-reports/ui-audit");
mkdirSync(out, { recursive: true });
const routes = [
  "/",
  "/login",
  "/signup",
  "/field",
  "/twin",
  "/flows",
  "/mind",
  "/knowledge",
  "/verify",
  "/nodes",
  "/incidents",
  "/approvals",
  "/workspaces",
  "/this-route-does-not-exist",
];
const sizes = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const browser = await chromium.launch();
const rows = [];
for (const [sizeName, viewport] of Object.entries(sizes)) {
  const ctx = await browser.newContext({ viewport });
  for (const route of routes) {
    const page = await ctx.newPage();
    const errors = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text().slice(0, 160)));
    page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 160)}`));
    const row = { size: sizeName, route };
    try {
      const resp = await page.goto(BASE + route, { waitUntil: "networkidle", timeout: 45000 });
      row.status = resp?.status();
      row.finalUrl = page.url().replace(BASE, "");
      row.h1 = await page.locator("h1").count();
      row.overflowX = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      await page.evaluate(axeSrc);
      const axe = await page.evaluate(async () => {
        const r = await globalThis.axe.run(document, { resultTypes: ["violations"] });
        return r.violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => `${v.id}(${v.impact}) x${v.nodes.length}`);
      });
      row.axe = axe;
      await page.screenshot({
        path: join(out, `${sizeName}-${route.replace(/\//g, "_") || "_root"}.png`),
      });
    } catch (e) {
      row.error = String(e).slice(0, 200);
    }
    row.consoleErrors = errors.slice(0, 3);
    rows.push(row);
    await page.close();
  }
  await ctx.close();
}
await browser.close();
writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, 1));
for (const r of rows)
  console.log(
    `${r.size.padEnd(7)} ${r.route.padEnd(12)} status=${r.status} -> ${r.finalUrl} h1=${r.h1} overflowX=${r.overflowX} axe=[${(r.axe ?? []).join("; ")}] console=${r.consoleErrors.length}${r.error ? " ERROR " + r.error : ""}`,
  );
