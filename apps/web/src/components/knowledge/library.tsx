"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  DOC_TYPES,
  blobToBase64,
  type DocType,
  type KnowledgeClient,
  type KnowledgeDocument,
  type Version,
} from "@ghostrelay/knowledge";
import { Badge, Button, Card, ErrorText, Field, Notice, Select, formatTime } from "@/components/ui";
import { errorMessage, hub, type Resource } from "@/lib/hub";
import { StatusBadge, usePoll } from "./common";

const ACCEPT = ".txt,.md,.markdown,.pdf,.docx,.html,.htm,.csv,.json,.log";
const MAX_BYTES = 5_000_000;

export interface Caps {
  write: boolean;
  manage: boolean;
  download: boolean;
}

function UploadForm({
  client,
  resources,
  onDone,
}: {
  client: KnowledgeClient;
  resources: Resource[];
  onDone: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<DocType>("manual");
  const [collection, setCollection] = useState("general");
  const [classification, setClassification] = useState<"general" | "restricted">("general");
  const [resourceId, setResourceId] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      if (file.size > MAX_BYTES)
        throw new Error(`Files up to ${String(MAX_BYTES / 1_000_000)} MB are accepted.`);
      const res = await client.upload({
        title: title.trim() || file.name,
        doc_type: docType,
        collection: collection.trim().toLowerCase() || "general",
        classification,
        resource_id: resourceId || null,
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 20),
        filename: file.name,
        media_type: file.type || "application/octet-stream",
        content_base64: await blobToBase64(file),
      });
      setFile(null);
      setTitle("");
      const input = document.getElementById("kb-file") as HTMLInputElement | null;
      if (input) input.value = "";
      if (res.unchanged) setError("This document was already uploaded with identical content.");
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Upload a document">
      <form onSubmit={(e) => void submit(e)} className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span>File ({ACCEPT.replaceAll(",", " ")})</span>
          <input
            id="kb-file"
            data-testid="kb-file"
            type="file"
            accept={ACCEPT}
            className="min-h-10 rounded-md border border-border bg-background px-3 py-2 text-sm"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ""));
            }}
          />
        </label>
        <Field
          label="Title"
          data-testid="kb-title"
          value={title}
          maxLength={300}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
        />
        <Select
          label="Type"
          value={docType}
          onChange={(e) => {
            setDocType(e.target.value as DocType);
          }}
        >
          {DOC_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
        <Field
          label="Collection"
          data-testid="kb-collection"
          value={collection}
          pattern="[a-z0-9][a-z0-9_-]{0,39}"
          hint="Lower case. Collections can be downloaded for offline use."
          onChange={(e) => {
            setCollection(e.target.value);
          }}
        />
        <Select
          label="Classification"
          value={classification}
          onChange={(e) => {
            setClassification(e.target.value as "general" | "restricted");
          }}
        >
          <option value="general">general</option>
          <option value="restricted">restricted (needs kb:read_restricted)</option>
        </Select>
        <Select
          label="Visible at"
          value={resourceId}
          onChange={(e) => {
            setResourceId(e.target.value);
          }}
        >
          <option value="">Whole workspace</option>
          {resources.map((r) => (
            <option key={r.id} value={r.id}>
              {r.type}: {r.name}
            </option>
          ))}
        </Select>
        <Field
          label="Tags (comma separated)"
          value={tags}
          onChange={(e) => {
            setTags(e.target.value);
          }}
        />
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" disabled={!file || busy}>
            {busy ? "Uploading…" : "Upload and index"}
          </Button>
          <span className="text-xs text-muted">
            Text is extracted and indexed in the background. The upload is recorded in the audit
            log.
          </span>
        </div>
        <div className="sm:col-span-2">
          <ErrorText message={error} />
        </div>
      </form>
    </Card>
  );
}

function VersionRow({
  v,
  onRetry,
  canWrite,
}: {
  v: Version;
  onRetry: () => void;
  canWrite: boolean;
}) {
  return (
    <tr className="border-t border-border align-top" data-testid="version-row">
      <td className="py-2 pr-3">
        v{v.version}
        {v.is_current && <span className="ml-1 text-xs text-ok">current</span>}
      </td>
      <td className="pr-3">
        <StatusBadge status={v.status} />
        {v.status === "indexed" && v.embed_state !== "done" && v.embed_state !== "skipped" && (
          <span className="ml-1 text-xs text-warn">embeddings {v.embed_state}</span>
        )}
      </td>
      <td className="pr-3 text-xs text-muted">
        {v.filename}
        <br />
        {v.chunk_count} passages · {v.extractor ?? "pending"} · {formatTime(v.created_at)}
        {v.note && <> · {v.note}</>}
      </td>
      <td className="text-xs">
        {v.last_error && (
          <span className="text-bad" title={v.last_error}>
            {v.last_error.slice(0, 80)} (attempt {v.attempts}/{v.max_attempts})
          </span>
        )}
        {canWrite &&
          (v.status === "failed" || (v.status === "indexed" && v.embed_state === "failed")) && (
            <button type="button" className="ml-2 text-accent-fg underline" onClick={onRetry}>
              Retry
            </button>
          )}
      </td>
    </tr>
  );
}

function DocumentDetail({
  client,
  doc,
  caps,
  onChanged,
  onClose,
}: {
  client: KnowledgeClient;
  doc: KnowledgeDocument;
  caps: Caps;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [text, setText] = useState<{ version: number; body: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    client.versions(doc.id).then(setVersions, (e: unknown) => {
      setError(errorMessage(e));
    });
  }, [client, doc.id]);
  useEffect(load, [load]);
  usePoll(
    load,
    3000,
    versions.some((v) => v.status === "queued" || v.status === "processing"),
  );

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function newVersion(file: File) {
    await act(async () => {
      const res = await client.addVersion(doc.id, {
        filename: file.name,
        media_type: file.type || "application/octet-stream",
        content_base64: await blobToBase64(file),
      });
      if (res.unchanged) throw new Error("Identical to the latest version; nothing was added.");
    });
  }

  return (
    <Card
      title={doc.title}
      actions={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-wrap gap-2 text-xs">
        <Badge>{doc.doc_type}</Badge>
        <Badge>{doc.collection}</Badge>
        {doc.classification === "restricted" && <Badge tone="suspended">restricted</Badge>}
        {doc.tags.map((t) => (
          <Badge key={t}>{t}</Badge>
        ))}
        {doc.source_ref && <Badge>source {doc.source_ref}</Badge>}
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="pb-1">Version</th>
              <th>Index</th>
              <th>File</th>
              <th>Problems</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <VersionRow
                key={v.id}
                v={v}
                canWrite={caps.write}
                onRetry={() => void act(() => client.retry(doc.id, v.version))}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {caps.write && (
          <label className="text-sm">
            <span className="mr-2">Add a new version</span>
            <input
              type="file"
              accept={ACCEPT}
              disabled={busy}
              data-testid="kb-new-version"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void newVersion(f);
                e.target.value = "";
              }}
            />
          </label>
        )}
        <Button
          variant="secondary"
          onClick={() => {
            const v = doc.current_version || versions.find((x) => x.status === "indexed")?.version;
            if (!v) return;
            client.versionText(doc.id, v).then(
              (r) => {
                setText({ version: v, body: r.text });
              },
              (e: unknown) => {
                setError(errorMessage(e));
              },
            );
          }}
        >
          View extracted text
        </Button>
        {caps.manage && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "Delete this document, all of its versions, its text and its search index entries? This cannot be undone.",
                )
              )
                void act(() => client.remove(doc.id)).then(onClose);
            }}
          >
            Delete document
          </Button>
        )}
      </div>
      <ErrorText message={error} />
      {text && (
        <details open className="mt-3">
          <summary className="cursor-pointer text-sm">Extracted text of v{text.version}</summary>
          <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded border border-border bg-background p-3 text-xs">
            {text.body}
          </pre>
        </details>
      )}
    </Card>
  );
}

export function Library({
  client,
  caps,
  refreshStatus,
}: {
  client: KnowledgeClient;
  caps: Caps;
  refreshStatus: () => void;
}) {
  const [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [total, setTotal] = useState(0);
  const [resources, setResources] = useState<Resource[]>([]);
  const [q, setQ] = useState("");
  const [collection, setCollection] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(() => {
    client
      .documents({
        ...(q ? { q } : {}),
        ...(collection ? { collection } : {}),
        ...(status ? { status } : {}),
        limit: 100,
      })
      .then(
        (r) => {
          setDocs(r.documents);
          setTotal(r.total);
          setLoaded(true);
          setError(null);
        },
        (e: unknown) => {
          setError(errorMessage(e));
          setLoaded(true);
        },
      );
  }, [client, q, collection, status]);
  useEffect(load, [load]);
  useEffect(() => {
    hub<Resource[]>(`/v1/workspaces/${client.workspaceId}/resources`).then(setResources, () => {
      setResources([]);
    });
  }, [client.workspaceId]);
  const busy = docs.some(
    (d) => d.latest && (d.latest.status === "queued" || d.latest.status === "processing"),
  );
  usePoll(
    () => {
      load();
      refreshStatus();
    },
    2500,
    busy,
  );
  const collections = [...new Set(docs.map((d) => d.collection))].sort();
  const openDoc = docs.find((d) => d.id === open) ?? null;

  return (
    <div className="flex flex-col gap-4">
      {caps.write ? (
        <UploadForm
          client={client}
          resources={resources}
          onDone={() => {
            load();
            refreshStatus();
          }}
        />
      ) : (
        <Notice>You can search and read documents. Uploading needs the kb:write permission.</Notice>
      )}
      {openDoc && (
        <DocumentDetail
          client={client}
          doc={openDoc}
          caps={caps}
          onChanged={() => {
            load();
            refreshStatus();
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      <Card title={`Documents (${String(total)})`}>
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          <Field
            label="Search titles"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
            }}
          />
          <Select
            label="Collection"
            value={collection}
            onChange={(e) => {
              setCollection(e.target.value);
            }}
          >
            <option value="">All</option>
            {collections.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
          <Select
            label="Index status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
            }}
          >
            <option value="">All</option>
            {["queued", "processing", "indexed", "failed"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </div>
        <ErrorText message={error} />
        {loaded && docs.length === 0 && !error && (
          <Notice>
            No documents match. Upload manuals, procedures, policies and reports above.
          </Notice>
        )}
        <ul className="flex flex-col divide-y divide-border" data-testid="document-list">
          {docs.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left hover:text-accent-fg"
                onClick={() => {
                  setOpen(d.id);
                }}
              >
                <span className="flex flex-col">
                  <span className="font-medium">{d.title}</span>
                  <span className="text-xs text-muted">
                    {d.doc_type} · {d.collection} · v{d.current_version || d.latest_version} ·{" "}
                    {formatTime(d.updated_at)}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {d.classification === "restricted" && <Badge tone="suspended">restricted</Badge>}
                  {d.latest && <StatusBadge status={d.latest.status} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
