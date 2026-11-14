#!/usr/bin/env node
// Quick environment diagnosis. Exits non-zero if a required tool is missing.
import { spawnSync } from "node:child_process";

const shell = process.platform === "win32";
const check = (cmd, args = ["--version"], timeout = 120_000) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", shell, timeout });
  if (r.error?.code === "ETIMEDOUT") return { ok: false, text: "timed out" };
  return r.status === 0
    ? { ok: true, text: (r.stdout || r.stderr).trim().split(/\r?\n/)[0] }
    : { ok: false, text: (r.stderr || r.stdout || "not found").trim().split(/\r?\n/)[0] };
};

const rows = [
  ["node (>=24)", check("node"), true],
  ["pnpm", check("pnpm"), true],
  ["uv", check("uv"), true],
  ["docker cli", check("docker", ["--version"], 30_000), false],
  ["docker daemon", check("docker", ["info", "--format", "{{.ServerVersion}}"], 30_000), false],
  ["docker compose", check("docker", ["compose", "version", "--short"], 30_000), false],
  ["pre-commit", check("pre-commit"), false],
];
let failed = false;
for (const [name, result, required] of rows) {
  const mark = result.ok ? "ok  " : required ? "FAIL" : "warn";
  if (!result.ok && required) failed = true;
  console.log(`${mark} ${name.padEnd(16)} ${result.text}`);
}
if (Number(process.versions.node.split(".")[0]) < 24) {
  console.log("FAIL node version is below 24");
  failed = true;
}
process.exit(failed ? 1 : 0);
