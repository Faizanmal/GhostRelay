// Chromium benchmark: bundles bench/browser-entry.ts with Vite, serves it on 127.0.0.1, runs it in
// Playwright's Chromium against real IndexedDB, and writes bench/.out/chromium-results.json.
// Requires bench/.out/events.json from `pnpm bench` (same signed workload as the Node run).
import { createReadStream, existsSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { build } from "vite";

const here = import.meta.dirname;
const out = join(here, ".out");
if (!existsSync(join(out, "events.json")))
  throw new Error("run `pnpm bench` first to generate bench/.out/events.json");

await build({
  configFile: false,
  logLevel: "warn",
  build: {
    outDir: join(out, "browser"),
    emptyOutDir: true,
    lib: {
      entry: join(here, "browser-entry.ts"),
      formats: ["iife"],
      name: "ghostBench",
      fileName: () => "bench.js",
    },
    minify: false,
  },
});
writeFileSync(
  join(out, "browser", "index.html"),
  '<!doctype html><meta charset="utf-8"><script src="./bench.js"></script>',
);

const files = {
  "/": join(out, "browser", "index.html"),
  "/bench.js": join(out, "browser", "bench.js"),
  "/events.json": join(out, "events.json"),
};
const server = createServer((req, res) => {
  const file = files[(req.url ?? "/").split("?")[0]];
  if (!file) return void res.writeHead(404).end();
  res.writeHead(200, {
    "content-type": file.endsWith(".js")
      ? "text/javascript"
      : file.endsWith(".json")
        ? "application/json"
        : "text/html",
  });
  createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("console", (m) => console.log(`[page] ${m.text()}`));
  await page.goto(`http://127.0.0.1:${port}/`);
  const results = await page.evaluate(() => window.runBench());
  const env = await page.evaluate(() => ({
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
  }));
  const report = {
    generatedAt: new Date().toISOString(),
    browser: { version: browser.version(), ...env },
    results,
  };
  writeFileSync(join(out, "chromium-results.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.close();
}
