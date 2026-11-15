"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { Row } from "@ghostrelay/kernel/core";
import {
  activity,
  actorName,
  commentsFor,
  evidenceFileState,
  evidenceFor,
  exportEvidencePack,
  type FileState,
  type Target,
} from "@ghostrelay/fieldops";
import { verifyEvidencePack } from "@ghostrelay/trustvault";
import { Button, ErrorText } from "@/components/ui";
import type { Runtime } from "@/lib/field/runtime";
import { Pill, txt, useRunner } from "./common";

const blobUrl = (bytes: Uint8Array, type: string) =>
  URL.createObjectURL(new Blob([bytes.slice().buffer], { type }));

/** One evidence file: signed record plus local file state (verified against the signed SHA-256). */
function FileRow({ rt, row }: { rt: Runtime; row: Row }) {
  const [state, setState] = useState<FileState | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const hash = txt(row["sha256"]);
  const mime = txt(row["mime"]);
  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    const check = () => {
      void evidenceFileState(rt.files, row).then(async (s) => {
        if (!alive) return;
        setState(s);
        if (s.state === "verified" && mime.startsWith("image/") && !objectUrl) {
          const bytes = await rt.files.get(hash);
          if (bytes && alive) {
            objectUrl = blobUrl(bytes, mime);
            setUrl(objectUrl);
          }
        }
      });
    };
    check();
    // Files arrive asynchronously over live sessions; keep checking.
    const timer = setInterval(check, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [rt, row, hash, mime]);
  const download = async () => {
    const bytes = await rt.files.get(hash);
    if (!bytes) return;
    const a = document.createElement("a");
    a.href = blobUrl(bytes, mime);
    a.download = txt(row["name"]);
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const kib = Math.max(1, Math.round(Number(row["size"]) / 1024));
  return (
    <li
      className="flex flex-col gap-1 rounded border border-border p-2"
      data-testid="evidence-item"
      data-file-state={state?.state ?? "checking"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="break-all">
          {txt(row["name"])}{" "}
          <span className="text-xs text-muted">
            · {kib} KiB · {actorName(rt.kernel, txt(row["by"]))}
          </span>
        </span>
        {state?.state === "verified" ? (
          <span className="flex items-center gap-2">
            <Pill
              value="verified"
              label={
                state.sharedWith
                  ? `hash verified · confirmed by ${String(state.sharedWith)} peer(s)`
                  : "hash verified · on this device"
              }
            />
            <button
              type="button"
              className="text-xs text-accent hover:underline"
              onClick={() => void download()}
            >
              Download
            </button>
          </span>
        ) : state?.state === "corrupt" ? (
          <Pill value="conflict" label="corrupt: does not match the signed hash" />
        ) : (
          <span title={state?.state === "waiting" ? state.detail : ""}>
            <Pill value="due" label="waiting for file" />
          </span>
        )}
      </div>
      {txt(row["note"]) && <p className="text-xs text-muted">{txt(row["note"])}</p>}
      {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL of a verified evidence file; next/image cannot optimize it */}
      {url && (
        <img src={url} alt={txt(row["name"])} className="max-h-48 w-fit rounded object-contain" />
      )}
      <p className="font-mono text-[10px] text-muted">sha256 {hash.slice(0, 24)}…</p>
    </li>
  );
}

function EvidenceSection({ rt, target }: { rt: Runtime; target: Target }) {
  const { run, error, busy } = useRunner(rt);
  const [note, setNote] = useState("");
  const rows = evidenceFor(rt.kernel, target);
  const attach = async (files: FileList | null) => {
    for (const file of [...(files ?? [])]) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await run({
        op: "evidence.attach",
        target,
        bytes,
        name: file.name || "photo.jpg",
        mime: file.type || "application/octet-stream",
        note,
      });
    }
    setNote("");
  };
  const picker = (label: string, capture: boolean, testId: string) => (
    <label className="flex min-h-10 cursor-pointer items-center rounded-md border border-border px-3 text-sm hover:bg-border/40">
      {label}
      <input
        type="file"
        className="sr-only"
        accept={capture ? "image/*" : "image/*,application/pdf,text/plain"}
        {...(capture ? { capture: "environment" as const } : { multiple: true })}
        disabled={busy}
        data-testid={testId}
        onChange={(e) => {
          const input = e.currentTarget;
          void attach(input.files).then(() => {
            input.value = "";
          });
        }}
      />
    </label>
  );
  return (
    <section aria-label="Evidence" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Evidence ({rows.length})</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-40 flex-1 flex-col gap-1 text-xs">
          <span>Note for the next file</span>
          <input
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-10 rounded-md border border-border bg-background px-2"
          />
        </label>
        {picker("Take photo", true, "evidence-camera")}
        {picker("Attach files", false, "evidence-file")}
      </div>
      <ErrorText message={error} />
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <FileRow key={r.id} rt={rt} row={r} />
        ))}
      </ul>
      <p className="text-xs text-muted">
        Files are stored on this device first and signed by hash. They reach other devices over a
        live connection (direct WebRTC or an edge node). Bundles and QR transfers carry the records
        only, so a file can show as waiting until a device that holds it connects.
      </p>
    </section>
  );
}

function Comments({ rt, target }: { rt: Runtime; target: Target }) {
  const { run, error, busy } = useRunner(rt);
  const rows = commentsFor(rt.kernel, target);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const text = String(new FormData(form).get("text") ?? "").trim();
    if (!text) return;
    void run({ op: "comment.add", target, text }).then((id) => {
      if (id) form.reset();
    });
  };
  return (
    <section aria-label="Comments" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Comments ({rows.length})</h3>
      <ul className="flex flex-col gap-1 text-sm" data-testid="comment-list">
        {rows.map((c) => (
          <li key={c.id} className="rounded bg-background/60 px-2 py-1">
            <span className="text-xs text-muted">{actorName(rt.kernel, txt(c["by"]))}: </span>
            {txt(c["text"])}
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={submit}>
        <input
          name="text"
          maxLength={2000}
          aria-label="Comment"
          placeholder="Add a comment"
          className="min-h-10 flex-1 rounded-md border border-border bg-background px-2 text-sm"
          data-testid="comment-input"
        />
        <Button type="submit" variant="secondary" disabled={busy}>
          Comment
        </Button>
      </form>
      <ErrorText message={error} />
    </section>
  );
}

/** Ledger history re-verified by TrustVault (signature and digest of every event), on demand. */
function History({ rt, target }: { rt: Runtime; target: Target }) {
  const [shown, setShown] = useState(false);
  const [packNote, setPackNote] = useState<string | null>(null);
  const h = shown ? activity(rt.kernel, target) : null;
  const exportPack = async () => {
    const pack = await exportEvidencePack({
      kernel: rt.kernel,
      signer: rt.signer,
      actor: rt.meta.actor,
      anchors: rt.meta.anchors,
      target,
    });
    const files: Record<string, Uint8Array> = {};
    for (const f of pack.files) {
      const bytes = await rt.files.get(f.sha256);
      if (bytes) files[f.sha256] = bytes;
    }
    const check = verifyEvidencePack(pack, files);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(pack, null, 1)], { type: "application/json" }),
    );
    a.download = `evidence-${target.type}-${target.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setPackNote(
      check.ok
        ? `Signed pack with ${String(pack.events.length)} events exported; it verifies offline.`
        : `Pack exported but does not verify: ${check.problems.join("; ")}`,
    );
  };
  return (
    <section aria-label="Activity history" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-medium">Activity</h3>
        <Button variant="secondary" onClick={() => setShown((s) => !s)}>
          {shown ? "Hide history" : "Show verified history"}
        </Button>
        <Button variant="secondary" onClick={() => void exportPack()}>
          Export evidence pack
        </Button>
      </div>
      {packNote && (
        <p className="text-xs text-muted" data-testid="pack-note">
          {packNote}
        </p>
      )}
      {h && (
        <>
          <p className="text-xs" data-testid="history-verdict">
            {h.ok
              ? `All ${String(h.entries.length)} events verified (Ed25519 signature and payload digest).`
              : "Some events failed verification."}
          </p>
          <ol className="flex flex-col gap-1 text-xs" data-testid="history">
            {h.entries.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap items-baseline gap-2 border-l-2 border-border pl-2"
              >
                <span className="text-muted">{new Date(e.wall).toLocaleString()}</span>
                <span>{e.summary}</span>
                <Pill
                  value={e.signature === "verified" ? "verified" : "conflict"}
                  label={e.signature}
                />
                {e.ledgerStatus !== "VALID" && <Pill value="conflict" label={e.ledgerStatus} />}
                {e.unsynced && <Pill value="local" label="not yet shared" />}
              </li>
            ))}
          </ol>
          <p className="text-[11px] text-muted">
            Times come from device clocks and are advisory; order is the ledger&apos;s causal order.
          </p>
        </>
      )}
    </section>
  );
}

export function RecordExtras({ rt, target }: { rt: Runtime; target: Target }) {
  return (
    <div className="flex flex-col gap-5 border-t border-border pt-4">
      <EvidenceSection rt={rt} target={target} />
      <Comments rt={rt} target={target} />
      <History rt={rt} target={target} />
    </div>
  );
}
