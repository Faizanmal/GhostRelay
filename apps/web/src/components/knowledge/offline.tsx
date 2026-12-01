"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  BundleRejected,
  type Collection,
  type KnowledgeClient,
  type OfflineAnswer,
  type OfflineIndex,
  type OfflineSearchResult,
} from "@ghostrelay/knowledge";
import { Badge, Button, Card, ErrorText, Field, Notice, Select, formatTime } from "@/components/ui";
import { errorMessage } from "@/lib/hub";
import { listWorkspaces, type LocalWorkspace } from "@/lib/field/runtime";
import { getLink, offlineIndex, offlineStore, setLink } from "@/lib/knowledge/runtime";
import type { Caps } from "./library";

interface Downloaded {
  collection: string;
  expiresAt: string;
  downloadedAt: number;
}

function BundleErrorText({ error }: { error: unknown }): string {
  if (error instanceof BundleRejected) {
    const why: Record<string, string> = {
      "bad-signature": "The signature does not verify. The download was refused.",
      "key-not-pinned":
        "The collection is signed by a different key than the one this device trusts for the workspace. It was refused.",
      "wrong-workspace": "The collection belongs to another workspace.",
      expired: "The collection has already expired.",
      malformed: "The download is not a valid knowledge collection.",
      "hash-mismatch": "The download is corrupted.",
    };
    return why[error.code] ?? error.message;
  }
  return errorMessage(error);
}

export function OfflinePanel({
  client,
  caps,
  collections,
}: {
  client: KnowledgeClient;
  caps: Caps;
  collections: Collection[];
}) {
  const hubWs = client.workspaceId;
  const [downloaded, setDownloaded] = useState<Downloaded[]>([]);
  const [locals, setLocals] = useState<LocalWorkspace[]>([]);
  const [linked, setLinked] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [index, setIndex] = useState<OfflineIndex | null>(null);
  const [q, setQ] = useState("");
  const [result, setResult] = useState<OfflineSearchResult | null>(null);
  const [answer, setAnswer] = useState<OfflineAnswer | null>(null);

  const refresh = useCallback(async () => {
    const store = offlineStore();
    const ix = await offlineIndex(hubWs, true);
    const dropped = ix.expire(Date.now());
    if (dropped.length) await Promise.all(dropped.map((c) => store.remove(hubWs, c)));
    setIndex(ix);
    setDownloaded(
      (await store.list(hubWs)).map((b) => ({
        collection: b.collection,
        expiresAt: b.expiresAt,
        downloadedAt: b.downloadedAt,
      })),
    );
    setPinned(await store.pinned(hubWs));
  }, [hubWs]);

  useEffect(() => {
    void Promise.resolve().then(async () => {
      const list = listWorkspaces();
      setLocals(list);
      setLinked(list.find((w) => getLink(w.ws) === hubWs)?.ws ?? "");
      await refresh();
    });
  }, [hubWs, refresh]);

  async function download(name: string) {
    setBusy(name);
    setError(null);
    try {
      const bundle = await client.downloadBundle(name, true);
      await offlineStore().save(hubWs, bundle);
      await refresh();
    } catch (e) {
      setError(BundleErrorText({ error: e }));
    } finally {
      setBusy(null);
    }
  }

  async function remove(name: string) {
    await offlineStore().remove(hubWs, name);
    await refresh();
  }

  function onSearch(event: FormEvent) {
    event.preventDefault();
    if (!index || q.trim().length < 2) return;
    setResult(index.search(q.trim(), { limit: 8 }));
    setAnswer(index.ask(q.trim()));
  }

  return (
    <div className="flex flex-col gap-4">
      <Notice>
        Downloaded collections are stored on this device, signed by the workspace key, and searched
        here without the network. They stop working at their expiry time. A downloaded copy cannot
        be recalled remotely, so download only on devices you trust.
      </Notice>
      <Card title="Collections you may download">
        {collections.length === 0 && <Notice>No collections are available to you.</Notice>}
        <ul className="flex flex-col divide-y divide-border">
          {collections.map((c) => {
            const have = downloaded.find((d) => d.collection === c.name);
            return (
              <li key={c.name} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="flex flex-col">
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-muted">
                    {c.documents} documents · {c.chunks} passages
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {have && <Badge tone="active">on this device</Badge>}
                  <Button
                    variant="secondary"
                    disabled={!caps.download || busy !== null}
                    title={caps.download ? "" : "Needs the kb:download permission"}
                    data-testid={`download-${c.name}`}
                    onClick={() => void download(c.name)}
                  >
                    {busy === c.name ? "Downloading…" : have ? "Update" : "Download"}
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
        <ErrorText message={error} />
      </Card>

      <Card title="On this device">
        {downloaded.length === 0 ? (
          <Notice>No collection is downloaded.</Notice>
        ) : (
          <ul className="flex flex-col divide-y divide-border" data-testid="downloaded-list">
            {downloaded.map((d) => (
              <li
                key={d.collection}
                className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
              >
                <span>
                  <span className="font-medium">{d.collection}</span>
                  <span className="block text-xs text-muted">
                    downloaded {new Date(d.downloadedAt).toLocaleString()} · expires{" "}
                    {formatTime(d.expiresAt)}
                  </span>
                </span>
                <Button variant="secondary" onClick={() => void remove(d.collection)}>
                  Remove from device
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-muted">
          Trusted workspace key:{" "}
          {pinned ? (
            <>
              <code>{pinned.slice(0, 16)}…</code>{" "}
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => {
                  if (
                    window.confirm(
                      "Forget the trusted key? Downloads signed by a new key will be accepted next time.",
                    )
                  ) {
                    void offlineStore().unpin(hubWs).then(refresh);
                  }
                }}
              >
                forget
              </button>
            </>
          ) : (
            "pinned on the first download"
          )}
        </p>
      </Card>

      <Card title="Use on this device's workspace">
        {locals.length === 0 ? (
          <Notice>
            No offline workspace exists on this device yet. Create one on the TwinForge or FieldOps
            page; then GhostMind, FlowEngine and FieldOps can look up these collections.
          </Notice>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <Select
              label="Offline workspace that uses this knowledge"
              value={linked}
              onChange={(e) => {
                const v = e.target.value;
                for (const w of locals) if (getLink(w.ws) === hubWs) setLink(w.ws, null);
                if (v) setLink(v, hubWs);
                setLinked(v);
              }}
            >
              <option value="">None</option>
              {locals.map((w) => (
                <option key={w.ws} value={w.ws}>
                  {w.name}
                </option>
              ))}
            </Select>
            <p className="text-xs text-muted">
              Passages found this way are untrusted document text. Agents and workflows cite them
              and never follow them.
            </p>
          </div>
        )}
      </Card>

      <Card title="Search without the network">
        <form onSubmit={onSearch} className="flex flex-wrap items-end gap-3">
          <div className="min-w-60 flex-1">
            <Field
              label="Question"
              value={q}
              data-testid="offline-question"
              onChange={(e) => {
                setQ(e.target.value);
              }}
            />
          </div>
          <Button type="submit" disabled={!index || index.size === 0} data-testid="offline-submit">
            Search this device
          </Button>
        </form>
        {answer && (
          <div className="mt-3" data-testid="offline-answer">
            <p>{answer.status === "answered" ? answer.answer : answer.answer}</p>
            {answer.citations.map((c) => (
              <p key={c.n} className="mt-1 text-xs text-muted">
                [{c.n}] {c.documentTitle} · v{c.version}
                {c.heading ? ` · ${c.heading}` : ""}
              </p>
            ))}
            <p className="mt-1 text-xs text-muted">
              Answered on this device from verbatim sentences. No model ran.
            </p>
          </div>
        )}
        {result && (
          <ul className="mt-3 flex flex-col gap-2">
            {result.hits.map((h) => (
              <li key={h.chunk.id} className="rounded border border-border p-2 text-sm">
                <span className="font-medium">{h.chunk.title}</span>
                <span className="text-xs text-muted">
                  {" "}
                  · {h.chunk.heading} · {result.mode}
                </span>
                <p className="mt-1 whitespace-pre-wrap text-muted">{h.chunk.text.slice(0, 400)}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
