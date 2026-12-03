"use client";

/**
 * Offline evidence verifier. Runs entirely in this browser tab: the bundle, passphrase and files never leave the
 * device. Re-checks every hash and signature with @ghostrelay/trustvault and reports valid, invalid,
 * unknown-trust or revoked-device per item.
 */
import "@/lib/zod-csp";
import { sha256Hex } from "@ghostrelay/kernel/core";
import {
  isKid,
  openBundle,
  parseBundle,
  parsePackage,
  TrustVaultError,
  verifyEvidencePackage,
  type EvidencePackage,
  type VerificationReport,
} from "@ghostrelay/trustvault";
import { useState, type FormEvent } from "react";
import { Badge, Button, Card, ErrorText, Field, Notice } from "@/components/ui";

const TONE: Record<string, string> = {
  valid: "accepted",
  invalid: "denied",
  "unknown-trust": "pending",
  "revoked-device": "revoked",
  missing: "expired",
  proven: "accepted",
  "not-proven": "denied",
  absent: "expired",
};

const EXPLAIN: Record<VerificationReport["overall"], string> = {
  valid:
    "Every hash and signature checks out, and every signer is vouched for by the anchors you pinned.",
  invalid: "Something was modified, is missing from the signed manifest, or does not verify.",
  "unknown-trust":
    "The data is intact, but at least one signer (or file) cannot be traced to the anchors you pinned.",
  "revoked-device":
    "The data is intact, but some of it was signed by a device that had been removed, and it cannot be shown to predate the removal.",
};

function State({ value }: { value: string }) {
  return <Badge tone={TONE[value] ?? value}>{value}</Badge>;
}

function parseAnchors(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text
    .split(/[\n,]/)
    .map((l) => l.trim())
    .filter(Boolean)) {
    const [kid, actor] = line.split("=").map((s) => s.trim());
    if (!kid || !actor || !isKid(kid)) return null;
    out[kid] = actor;
  }
  return out;
}

export default function VerifyPage() {
  const [file, setFile] = useState<File | null>(null);
  const [extra, setExtra] = useState<File[]>([]);
  const [passphrase, setPassphrase] = useState("");
  const [anchors, setAnchors] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<VerificationReport | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setReport(null);
    if (!file) return setError("Choose an evidence bundle or package file.");
    const pinned = anchors.trim() ? parseAnchors(anchors) : undefined;
    if (pinned === null)
      return setError("Anchors must be lines of the form <device key>=<principal>.");
    setBusy(true);
    try {
      // Let the busy state render before the (synchronous) scrypt and verification work.
      await new Promise((r) => setTimeout(r, 0));
      const text = await file.text();
      const typ = (JSON.parse(text) as { typ?: unknown }).typ;
      let pkg: EvidencePackage;
      let files: Record<string, Uint8Array> = {};
      if (typ === "evidence-bundle") {
        if (!passphrase)
          throw new TrustVaultError(
            "ValidationError",
            "This bundle is encrypted. Enter its passphrase.",
          );
        const opened = openBundle(parseBundle(text), { kind: "passphrase", passphrase });
        pkg = opened.pkg;
        files = opened.files;
      } else {
        pkg = parsePackage(text);
      }
      for (const f of extra) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        files[sha256Hex(bytes)] = bytes;
      }
      setReport(verifyEvidencePackage(pkg, files, pinned ? { anchors: pinned } : {}));
    } catch (err) {
      setError(
        err instanceof TrustVaultError || err instanceof SyntaxError
          ? err.message
          : "The file could not be verified.",
      );
    } finally {
      setBusy(false);
      setPassphrase("");
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        <p className="text-xs uppercase tracking-widest text-muted">TrustVault</p>
        <h1 className="text-2xl font-semibold">Verify evidence</h1>
        <p className="text-sm text-muted">
          Checks an evidence bundle or package on this device without a network or a ledger. Nothing
          is uploaded.
        </p>
      </header>

      <Card title="Input">
        <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <label className="flex flex-col gap-1 text-sm">
            <span>Evidence bundle (.json, encrypted) or evidence package (.json)</span>
            <input
              data-testid="verify-file"
              type="file"
              accept="application/json,.json"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <Field
            label="Bundle passphrase"
            type="password"
            autoComplete="off"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            hint="Only needed for encrypted bundles. Cleared after each check."
          />
          <label className="flex flex-col gap-1 text-sm">
            <span>Pinned trust anchors</span>
            <textarea
              data-testid="verify-anchors"
              className="min-h-20 rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
              placeholder="device-key=principal (one per line)"
              value={anchors}
              onChange={(e) => setAnchors(e.target.value)}
            />
            <span className="text-xs text-muted">
              Get the owner&apos;s device key from someone you trust and compare its fingerprint.
              Without pinned anchors the package&apos;s own claim is used and the result is at best
              unknown-trust.
            </span>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span>Evidence files (optional, for packages that do not carry the bytes)</span>
            <input
              type="file"
              multiple
              onChange={(e) => setExtra(e.target.files ? [...e.target.files] : [])}
            />
          </label>
          <div>
            <Button type="submit" disabled={busy}>
              {busy ? "Verifying…" : "Verify"}
            </Button>
          </div>
          <ErrorText message={error} />
        </form>
      </Card>

      {report && (
        <>
          <Card title="Result">
            <div
              className="flex flex-col gap-2"
              data-testid="verify-overall"
              data-state={report.overall}
            >
              <p className="text-xl font-semibold">
                <State value={report.overall} />
              </p>
              <p className="text-sm">{EXPLAIN[report.overall]}</p>
              <p className="text-xs text-muted">
                Workspace {report.workspace} · subject {report.subject.type}:{report.subject.id} ·
                anchors {report.anchorsSource} · manifest {report.manifest.id.slice(0, 16)}
              </p>
              <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
                {Object.entries(report.counts).map(([k, n]) => (
                  <div key={k} className="rounded border border-border p-2">
                    <dt className="text-xs text-muted">{k}</dt>
                    <dd className="text-lg">{n}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Card>

          <Card title="Manifest and checkpoint">
            <ul className="flex flex-col gap-1 text-sm">
              <li>
                Manifest <State value={report.manifest.state} />{" "}
                <span className="text-muted">{report.manifest.reasons.join("; ")}</span>
              </li>
              <li>
                Checkpoint <State value={report.checkpoint.state} />{" "}
                <span className="text-muted">{report.checkpoint.reasons.join("; ")}</span>
              </li>
            </ul>
          </Card>

          <Card title="Files">
            {report.items.length ? (
              <ul className="flex flex-col divide-y divide-border text-sm">
                {report.items.map((i) => (
                  <li
                    key={i.sha256}
                    className="flex flex-wrap items-center gap-2 py-2"
                    data-testid="verify-item"
                  >
                    <State value={i.state} />
                    <span className="font-medium">{i.name}</span>
                    <span className="font-mono text-xs text-muted">{i.sha256.slice(0, 16)}</span>
                    <span className="text-xs text-muted">{i.size} bytes</span>
                    <span className="text-xs text-muted">{i.reasons.join("; ")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <Notice>No files are listed in this manifest.</Notice>
            )}
          </Card>

          <Card title="Signed events">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="p-1">State</th>
                    <th className="p-1">Event</th>
                    <th className="p-1">Type</th>
                    <th className="p-1">Signed as</th>
                    <th className="p-1">Checkpoint</th>
                    <th className="p-1">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {report.events.map((e) => (
                    <tr
                      key={e.id}
                      className="border-t border-border"
                      data-testid="verify-event"
                      data-state={e.state}
                    >
                      <td className="p-1">
                        <State value={e.state} />
                      </td>
                      <td className="p-1 font-mono text-xs">{e.id.slice(0, 12)}</td>
                      <td className="p-1">{e.type}</td>
                      <td className="p-1">{e.actor}</td>
                      <td className="p-1">
                        <State value={e.included} />
                      </td>
                      <td className="p-1 text-xs text-muted">{e.reasons.join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card title="Devices">
            <ul className="flex flex-col gap-1 text-sm">
              {report.devices.map((d) => (
                <li key={d.kid} className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      d.status === "removed"
                        ? "revoked"
                        : d.status === "unknown"
                          ? "pending"
                          : "trusted"
                    }
                  >
                    {d.status}
                  </Badge>
                  <span className="font-mono text-xs">{d.fingerprint}</span>
                  <span>{d.actor}</span>
                  {d.rotatedTo && (
                    <span className="text-xs text-muted">
                      key rotated to {d.rotatedTo.slice(0, 8)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          <Notice>
            {report.scope.map((s) => (
              <span key={s} className="block">
                {s}
              </span>
            ))}
          </Notice>
        </>
      )}
    </main>
  );
}
