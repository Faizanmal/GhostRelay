#!/usr/bin/env node
// Fails if the committed OpenAPI document or generated TypeScript types are out of date.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const shell = process.platform === "win32";

const gen = spawnSync("pnpm", ["--filter", "@ghostrelay/contracts", "contracts:generate"], {
  cwd: ROOT,
  stdio: "inherit",
  shell,
});
if (gen.status !== 0) process.exit(gen.status ?? 1);

const diff = spawnSync(
  "git",
  [
    "diff",
    "--exit-code",
    "--",
    "packages/contracts/openapi.json",
    "packages/contracts/src/schema.d.ts",
  ],
  { cwd: ROOT, stdio: "inherit" },
);
if (diff.status !== 0) {
  console.error(
    "\ncontracts: generated contract differs from the committed one. Run `pnpm contracts:generate` and commit.",
  );
  process.exit(1);
}
console.log("contracts: up to date");
