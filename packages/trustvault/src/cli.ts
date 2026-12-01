import { readFile } from "node:fs/promises";
import { runCli } from "./cli-core";

const code = await runCli(process.argv.slice(2), {
  readText: (path) => readFile(path, "utf8"),
  env: process.env,
  out: (t) => process.stdout.write(`${t}\n`),
  err: (t) => process.stderr.write(`${t}\n`),
});
process.exitCode = code;
