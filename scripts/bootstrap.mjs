#!/usr/bin/env node
// Reproducible developer bootstrap. Idempotent: safe to run repeatedly.
//   1. checks required tools
//   2. creates .env from .env.example with random secrets (never overwrites an existing .env)
//   3. installs JS (pnpm, frozen lockfile) and Python (uv, locked) dependencies
//   4. installs pre-commit git hooks (if pre-commit is available)
// Flags: --skip-install  --skip-hooks  --with-browsers (installs the Playwright Chromium build)
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));
const isWindows = process.platform === "win32";

function run(cmd, cmdArgs, options = {}) {
  console.log(`$ ${cmd} ${cmdArgs.join(" ")}`);
  const result = spawnSync(cmd, cmdArgs, {
    stdio: "inherit",
    cwd: ROOT,
    shell: isWindows,
    ...options,
  });
  if (result.status !== 0) {
    console.error(`bootstrap: command failed (${cmd} ${cmdArgs.join(" ")})`);
    process.exit(result.status ?? 1);
  }
}

function version(cmd, cmdArgs = ["--version"], timeout = 180_000) {
  // Bounded: a wedged Docker Desktop can make even `docker --version` hang indefinitely.
  const result = spawnSync(cmd, cmdArgs, { encoding: "utf8", shell: isWindows, timeout });
  return result.status === 0 ? (result.stdout || result.stderr).trim().split(/\r?\n/)[0] : null;
}

console.log("GhostRelay bootstrap\n");
const required = { node: process.version, pnpm: version("pnpm"), uv: version("uv") };
const optional = {
  docker: version("docker", ["--version"], 30_000),
  "pre-commit": version("pre-commit"),
};
for (const [name, v] of Object.entries(required)) {
  console.log(`  ${name.padEnd(11)} ${v ?? "MISSING"}`);
}
for (const [name, v] of Object.entries(optional)) {
  console.log(`  ${name.padEnd(11)} ${v ?? "not found (optional)"}`);
}
const missing = Object.entries(required)
  .filter(([, v]) => v === null)
  .map(([k]) => k);
if (missing.length) {
  console.error(
    `\nbootstrap: missing required tools: ${missing.join(", ")}. See docs/development/setup.md.`,
  );
  process.exit(1);
}
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 24) {
  console.error(
    `bootstrap: Node ${process.versions.node} is too old; need >= 24 (26 recommended).`,
  );
  process.exit(1);
}

// .env with generated secrets. Each CHANGE_ME line gets its own secret, and URLs reuse the matching
// component password so the file stays internally consistent.
const envPath = join(ROOT, ".env");
if (existsSync(envPath)) {
  console.log("\n.env exists, leaving it unchanged.");
} else {
  const secret = () => randomBytes(24).toString("base64url");
  const values = {
    GR_POSTGRES_PASSWORD: secret(),
    GR_REDIS_PASSWORD: secret(),
    GR_NATS_PASSWORD: secret(),
    GR_MQTT_PASSWORD: secret(),
    GR_S3_ACCESS_KEY: `GR${randomBytes(9).toString("hex").toUpperCase()}`,
    GR_S3_SECRET_KEY: secret(),
    GR_GRAFANA_ADMIN_PASSWORD: secret(),
    // 32-byte key-encryption key for workspace signing keys (ADR 0020). Node's base64url has no padding.
    GR_KEY_ENCRYPTION_KEY: randomBytes(32).toString("base64url"),
  };
  const content = readFileSync(join(ROOT, ".env.example"), "utf8")
    .split(/\r?\n/)
    .map((line) => {
      const key = line.split("=")[0];
      if (key && key in values) return `${key}=${values[key]}`;
      if (key === "GR_DATABASE_URL") return line.replace("CHANGE_ME", values.GR_POSTGRES_PASSWORD);
      if (key === "GR_REDIS_URL") return line.replace("CHANGE_ME", values.GR_REDIS_PASSWORD);
      return line;
    })
    .join("\n");
  if (content.split("\n").some((line) => !line.startsWith("#") && line.includes("CHANGE_ME"))) {
    console.error("bootstrap: .env.example contains an unmapped CHANGE_ME placeholder.");
    process.exit(1);
  }
  writeFileSync(envPath, content, { mode: 0o600 });
  console.log("\nCreated .env with generated development secrets (not committed).");
}

if (!args.has("--skip-install")) {
  run("pnpm", ["install", "--frozen-lockfile"]);
  run("uv", ["sync", "--locked"], { cwd: join(ROOT, "services", "api") });
  if (args.has("--with-browsers")) run("pnpm", ["--filter", "@ghostrelay/web", "e2e:install"]);
}

if (args.has("--skip-hooks")) {
  console.log("\nSkipping git hook installation (--skip-hooks).");
} else if (optional["pre-commit"]) {
  // Hook environments (for example gitleaks) are built lazily on first commit to keep bootstrap fast.
  run("pre-commit", ["install"]);
} else {
  console.log(
    "\npre-commit not found; skipping git hook installation (`uv tool install pre-commit`).",
  );
}

console.log(`
Next steps:
  pnpm infra:up            # start Postgres, Redis, NATS, MQTT, S3 (profiles from GR_COMPOSE_PROFILES)
  pnpm db:migrate          # apply database migrations
  pnpm infra:init          # create the S3 bucket and NATS stream
  pnpm dev                 # run web (http://127.0.0.1:3000) and API (http://127.0.0.1:8000)
  pnpm verify              # full verification suite
`);
