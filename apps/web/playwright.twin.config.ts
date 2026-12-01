import { defineConfig, devices } from "@playwright/test";

/**
 * TwinForge browser tests. The twin runs on a local-first workspace (IndexedDB ledger and telemetry store) and
 * needs no hub API, so only the production web build is started. Run: `pnpm e2e:twin` after `pnpm build`.
 */
const WEB_PORT = Number(process.env["PLAYWRIGHT_TWIN_PORT"] ?? 3101);
// Never reuse a running server: a stale `next start` serves an old chunk manifest after a rebuild
// (ChunkLoadError, seen 2026-11-18). A busy port then fails the run instead of testing the wrong build.
const reuse = false;
export default defineConfig({
  testDir: "./e2e",
  // Local-first journeys (TwinForge, FlowEngine, TrustVault verifier, GhostMind): no hub API needed.
  testMatch: /(twin|flows|verify|mind).*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "test-results/twin-results.json" }]],
  expect: { timeout: 20_000 },
  timeout: 600_000,
  use: {
    actionTimeout: 30_000,
    baseURL: `http://127.0.0.1:${String(WEB_PORT)}`,
    trace: "retain-on-failure",
    launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec next start --hostname 127.0.0.1 --port ${String(WEB_PORT)}`,
    url: `http://127.0.0.1:${String(WEB_PORT)}/api/health`,
    reuseExistingServer: reuse,
    timeout: 120_000,
    env: { GR_ENV: "test" },
  },
});
