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
// The API needs a final CPython 3.14 release. uv versions older than the stable 3.14 metadata (e.g. 0.8.3)
// resolve ">=3.14" to 3.14.0rc1, on which pydantic fails at import (`prefer_fwd_module`). Seen 2026-11-18.
const apiPython = () => {
  const found = spawnSync("uv", ["python", "find"], {
    encoding: "utf8",
    shell,
    timeout: 60_000,
    cwd: new URL("../services/api/", import.meta.url),
  });
  const exe = found.status === 0 ? found.stdout.trim().split(/\r?\n/)[0] : "";
  if (!exe) return { ok: false, text: "no Python 3.14 found (run `uv python install 3.14`)" };
  const r = spawnSync(
    exe,
    [
      "-c",
      "import sys; print(sys.version.split()[0]); sys.exit(sys.version_info.releaselevel != 'final')",
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  const version = (r.stdout || "").trim();
  return r.status === 0
    ? { ok: true, text: version }
    : {
        ok: false,
        text: `${version || exe} is a pre-release: run \`uv self update\`, \`uv python install 3.14\`, then recreate services/api/.venv`,
      };
};
rows.splice(3, 0, ["api python", apiPython(), true]);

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
