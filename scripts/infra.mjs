#!/usr/bin/env node
// Thin wrapper over `docker compose` with GhostRelay defaults and profile selection.
//   pnpm infra:up [profile ...]     default: profiles in GR_COMPOSE_PROFILES or "all"
//   pnpm infra:down [--volumes]     stops everything (all profiles)
//   pnpm infra:ps | infra:logs [service] | infra:config [profile ...]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const COMPOSE_FILE = join(ROOT, "infra", "compose.yaml");
const ENV_FILE = join(ROOT, ".env");
const PROFILES = ["postgres", "redis", "nats", "mqtt", "s3", "observability", "app", "all"];

function fail(message) {
  console.error(`infra: ${message}`);
  process.exit(1);
}

function envDefaultProfiles() {
  if (!existsSync(ENV_FILE)) return ["all"];
  const line = readFileSync(ENV_FILE, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("GR_COMPOSE_PROFILES="));
  const value = line?.slice("GR_COMPOSE_PROFILES=".length).trim();
  return value
    ? value
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : ["all"];
}

function compose(args, profiles) {
  if (!existsSync(ENV_FILE))
    fail("missing .env. Run `pnpm bootstrap` first (it creates .env from .env.example).");
  for (const profile of profiles) {
    if (!PROFILES.includes(profile))
      fail(`unknown profile '${profile}'. Valid: ${PROFILES.join(", ")}`);
  }
  const profileArgs = profiles.flatMap((p) => ["--profile", p]);
  const full = ["compose", "-f", COMPOSE_FILE, "--env-file", ENV_FILE, ...profileArgs, ...args];
  console.log(`$ docker ${full.join(" ")}`);
  const result = spawnSync("docker", full, { stdio: "inherit", cwd: ROOT });
  if (result.error) fail(`could not run docker: ${result.error.message}`);
  process.exit(result.status ?? 1);
}

const [command, ...rest] = process.argv.slice(2);
const flags = rest.filter((a) => a.startsWith("-"));
const names = rest.filter((a) => !a.startsWith("-"));

switch (command) {
  case "up":
    compose(
      ["up", "-d", "--wait", "--wait-timeout", "180", ...flags],
      names.length ? names : envDefaultProfiles(),
    );
    break;
  case "down":
    compose(["down", "--remove-orphans", ...flags], ["all", "app"]);
    break;
  case "ps":
    compose(["ps"], ["all", "app"]);
    break;
  case "logs":
    compose(["logs", "--tail", "200", ...flags, ...names], ["all", "app"]);
    break;
  case "config":
    compose(["config", "--quiet", ...flags], names.length ? names : ["all", "app"]);
    break;
  default:
    fail("usage: infra.mjs <up|down|ps|logs|config> [profiles|service] [flags]");
}
