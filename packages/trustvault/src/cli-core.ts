/**
 * `trustvault` command line (testable core). Secrets are read from environment variables named on the command
 * line, never from arguments, so they do not appear in shell history or process listings.
 *
 *   trustvault verify <bundle.json|package.json> [--anchors kid=actor,...] [--passphrase-env NAME]
 *                     [--recipient-key-env NAME] [--expect-workspace WS] [--json]
 *   trustvault fingerprint <kid>
 *
 * Exit codes: 0 overall valid, 1 anything else (invalid, unknown-trust, revoked-device), 2 usage or input error.
 */
import { parseBundle, openBundle, type BundleSecret } from "./bundle";
import { decodeB64u } from "./bytes";
import { parsePackage } from "./manifest";
import { isKid, keyFingerprint, TrustVaultError } from "./spec";
import { verifyEvidencePackage, type VerificationReport } from "./verify";

export interface CliIo {
  readText(path: string): Promise<string>;
  env: Readonly<Record<string, string | undefined>>;
  out(text: string): void;
  err(text: string): void;
}

const USAGE = `usage:
  trustvault verify <file> [--anchors kid=actor,...] [--passphrase-env NAME] [--recipient-key-env NAME]
                    [--expect-workspace WS] [--json]
  trustvault fingerprint <kid>`;

function flags(args: string[]): { positional: string[]; opts: Map<string, string | true> } {
  const positional: string[] = [];
  const opts = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const name = a.slice(2);
    if (name === "json") opts.set(name, true);
    else {
      const v = args[++i];
      if (v === undefined) throw new TrustVaultError("ValidationError", `--${name} needs a value`);
      opts.set(name, v);
    }
  }
  return { positional, opts };
}

function parseAnchors(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of text.split(",")) {
    const [kid, actor] = pair.split("=");
    if (!kid || !actor || !isKid(kid))
      throw new TrustVaultError("ValidationError", `invalid anchor "${pair}" (expected kid=actor)`);
    out[kid] = actor;
  }
  return out;
}

export function formatReport(r: VerificationReport): string {
  const lines = [
    `OVERALL: ${r.overall.toUpperCase()}`,
    `workspace ${r.workspace}  subject ${r.subject.type}:${r.subject.id}  anchors ${r.anchorsSource}`,
    `manifest ${r.manifest.id.slice(0, 16)}  ${r.manifest.state}${r.manifest.reasons.length ? `  (${r.manifest.reasons.join("; ")})` : ""}`,
    `checkpoint ${r.checkpoint.state}${r.checkpoint.reasons.length ? `  (${r.checkpoint.reasons.join("; ")})` : ""}`,
    "",
    "events:",
    ...r.events.map(
      (e) =>
        `  ${e.state.padEnd(15)} ${e.id.slice(0, 12)}  ${e.type.padEnd(30)} ${e.actor}${e.reasons.length ? `  - ${e.reasons.join("; ")}` : ""}`,
    ),
    "",
    "files:",
    ...(r.items.length
      ? r.items.map(
          (i) =>
            `  ${i.state.padEnd(15)} ${i.sha256.slice(0, 12)}  ${i.name} (${String(i.size)} bytes)${i.reasons.length ? `  - ${i.reasons.join("; ")}` : ""}`,
        )
      : ["  (none)"]),
    "",
    "devices:",
    ...r.devices.map(
      (d) =>
        `  ${d.status.padEnd(9)} ${d.fingerprint}  ${d.actor}${d.rotatedTo ? `  rotated to ${d.rotatedTo.slice(0, 8)}` : ""}`,
    ),
    "",
    ...r.scope.map((s) => `note: ${s}`),
  ];
  return lines.join("\n");
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  try {
    const [command, ...rest] = argv;
    const { positional, opts } = flags(rest);
    if (command === "fingerprint") {
      const kid = positional[0];
      if (!kid || !isKid(kid)) throw new TrustVaultError("ValidationError", "expected a key id");
      io.out(keyFingerprint(kid));
      return 0;
    }
    if (command !== "verify" || positional.length !== 1) {
      io.err(USAGE);
      return 2;
    }
    const text = await io.readText(positional[0] ?? "");
    const raw = JSON.parse(text) as { typ?: unknown };
    let pkg;
    let files: Record<string, Uint8Array> = {};
    if (raw.typ === "evidence-bundle") {
      const bundle = parseBundle(text);
      let secret: BundleSecret;
      const passEnv = opts.get("passphrase-env");
      const keyEnv = opts.get("recipient-key-env");
      if (typeof passEnv === "string") {
        const passphrase = io.env[passEnv];
        if (!passphrase)
          throw new TrustVaultError(
            "ValidationError",
            `environment variable ${passEnv} is not set`,
          );
        secret = { kind: "passphrase", passphrase };
      } else if (typeof keyEnv === "string") {
        const key = io.env[keyEnv];
        if (!key)
          throw new TrustVaultError("ValidationError", `environment variable ${keyEnv} is not set`);
        secret = { kind: "recipient", secretKey: decodeB64u(key, 32) };
      } else
        throw new TrustVaultError(
          "ValidationError",
          "encrypted bundle: pass --passphrase-env or --recipient-key-env",
        );
      const ws = opts.get("expect-workspace");
      const opened = openBundle(bundle, secret, typeof ws === "string" ? ws : undefined);
      pkg = opened.pkg;
      files = opened.files;
    } else {
      pkg = parsePackage(text);
    }
    const anchorsText = opts.get("anchors");
    const report = verifyEvidencePackage(
      pkg,
      files,
      typeof anchorsText === "string" ? { anchors: parseAnchors(anchorsText) } : {},
    );
    io.out(opts.get("json") ? JSON.stringify(report, null, 2) : formatReport(report));
    return report.overall === "valid" ? 0 : 1;
  } catch (error) {
    const message =
      error instanceof TrustVaultError || error instanceof SyntaxError
        ? error.message
        : "unexpected error";
    io.err(`error: ${message}`);
    return 2;
  }
}
