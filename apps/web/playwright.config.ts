import { defineConfig, devices } from "@playwright/test";

const WEB_PORT = Number(process.env["PLAYWRIGHT_WEB_PORT"] ?? 3100);
const API_PORT = Number(process.env["PLAYWRIGHT_API_PORT"] ?? 8100);
const reuse = !process.env["CI"];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${String(WEB_PORT)}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Starts the FastAPI service (no infrastructure dependencies enabled) and the production web build.
  webServer: [
    {
      // API with an injected PostgreSQL engine (PGlite locally, GR_TEST_DATABASE_URL in CI); see the script docstring.
      command: "uv run python scripts/e2e_server.py",
      cwd: "../../services/api",
      url: `http://127.0.0.1:${String(API_PORT)}/health`,
      reuseExistingServer: reuse,
      timeout: 240_000,
      env: {
        GR_PORT: String(API_PORT),
        ...(process.env["GR_TEST_DATABASE_URL"]
          ? { GR_TEST_DATABASE_URL: process.env["GR_TEST_DATABASE_URL"] }
          : {}),
      },
    },
    {
      command: `pnpm exec next start --hostname 127.0.0.1 --port ${String(WEB_PORT)}`,
      url: `http://127.0.0.1:${String(WEB_PORT)}/api/health`,
      reuseExistingServer: reuse,
      timeout: 120_000,
      env: {
        GR_ENV: "test",
        GR_API_BASE_URL: `http://127.0.0.1:${String(API_PORT)}`,
      },
    },
  ],
});
