"use client";

import { useState, type FormEvent } from "react";
import { ASSET_STATUSES } from "@ghostrelay/kernel/core";
import {
  CRITICALITIES,
  PASSPORT_FIELDS,
  assetDetail,
  kinds,
  searchAssets,
  type PassportField,
} from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import {
  ConflictNote,
  Empty,
  Pill,
  RecordLink,
  SyncMark,
  dayText,
  formText,
  txt,
  useRunner,
  type ViewProps,
} from "./common";
import { AssetLabel, AssetScanner } from "./qr-assets";

const PASSPORT_LABELS: Record<PassportField, string> = {
  serial: "Serial number",
  manufacturer: "Manufacturer",
  model: "Model",
  installedOn: "Installed on (YYYY-MM-DD)",
  warrantyUntil: "Warranty until (YYYY-MM-DD)",
  location: "Location",
  notes: "Notes",
  criticality: "Criticality",
};

export function StatusButtons({ v, assetId }: { v: ViewProps; assetId: string }) {
  const { run, error } = useRunner(v.rt);
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap gap-1">
        {ASSET_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            className="min-h-8 rounded border border-border px-2 py-0.5 text-xs hover:bg-border/40"
            onClick={() =>
              void run({ op: "asset.setStatus", assetId, status: s, reason: "field check" })
            }
          >
            {s.replace(/_/g, " ")}
          </button>
        ))}
      </span>
      <ErrorText message={error} />
    </span>
  );
}

function sites(v: ViewProps) {
  return v.rt.kernel.rows("rm_sites").map((s) => ({ id: s.id, name: txt(s["name"]) }));
}

export function AssetsView(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const [text, setText] = useState("");
  const [siteId, setSiteId] = useState("");
  const [status, setStatus] = useState("");
  const [kind, setKind] = useState("");
  const allSites = sites(v);
  const list = searchAssets(v.rt.kernel, {
    text,
    ...(siteId ? { siteId } : {}),
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
  });
  const register = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void run({
      op: "asset.register",
      name: formText(f, "name"),
      kind: formText(f, "kind") || "equipment",
      siteId: formText(f, "siteId"),
    }).then((id) => {
      if (id) form.reset();
    });
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card title="Assets">
        <div className="mb-3 grid gap-2 sm:grid-cols-4">
          <Field
            label="Search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="name, serial, model…"
            data-testid="asset-search"
          />
          <Select label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">All sites</option>
            {allSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            {ASSET_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, " ")}
              </option>
            ))}
          </Select>
          <Select label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Any kind</option>
            {kinds(v.rt.kernel).map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </Select>
        </div>
        <ul className="flex flex-col divide-y divide-border text-sm" data-testid="asset-list">
          {list.map((a) => (
            <li key={a.id} className="flex flex-col gap-1 py-2" data-testid={`asset-${a.name}`}>
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <RecordLink target={{ type: "asset", id: a.id }} label={a.name} open={v.open} />
                  <span className="text-xs text-muted">
                    {a.kind} · {a.siteName}
                    {a.passport["serial"] ? ` · ${a.passport["serial"]}` : ""}
                  </span>
                  <SyncMark count={v.unsynced.get(`asset:${a.id}`)} />
                </span>
                <span className="flex items-center gap-2">
                  {a.openWorkOrders > 0 && (
                    <Pill value="open" label={`${String(a.openWorkOrders)} WO`} />
                  )}
                  {a.openIncidents > 0 && (
                    <Pill value="declared" label={`${String(a.openIncidents)} incident`} />
                  )}
                  <Pill value={a.status} label={a.status} />
                </span>
              </span>
              <StatusButtons v={v} assetId={a.id} />
              {a.statusConflict && (
                <ConflictNote>
                  Conflicting status decisions: treated as the most restrictive.
                </ConflictNote>
              )}
              {a.passportConflicts.length > 0 && (
                <ConflictNote>
                  Passport fields with concurrent values: {a.passportConflicts.join(", ")}
                </ConflictNote>
              )}
            </li>
          ))}
          {!list.length && <Empty>No assets match.</Empty>}
        </ul>
      </Card>
      <div className="flex flex-col gap-6">
        <Card title="Identify by QR label">
          <AssetScanner ws={v.rt.meta.ws} onAsset={(id) => v.open({ type: "asset", id })} />
        </Card>
        <Card title="Register asset">
          <form className="flex flex-col gap-2" onSubmit={register}>
            <Field
              label="Register asset"
              name="name"
              required
              maxLength={120}
              data-testid="asset-name"
            />
            <Field
              label="Kind"
              name="kind"
              maxLength={60}
              placeholder="equipment"
              list="asset-kinds"
            />
            <datalist id="asset-kinds">
              {kinds(v.rt.kernel).map((k) => (
                <option key={k} value={k} />
              ))}
            </datalist>
            <Select label="Site" name="siteId" defaultValue={allSites[0]?.id}>
              {allSites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Button type="submit" disabled={busy}>
              Register
            </Button>
            <ErrorText message={error} />
          </form>
        </Card>
      </div>
    </div>
  );
}

export function AssetDetail({ v, assetId }: { v: ViewProps; assetId: string }) {
  const { run, error, busy } = useRunner(v.rt);
  const a = assetDetail(v.rt.kernel, assetId);
  if (!a) return <Empty>This asset is not in the local ledger yet.</Empty>;
  const templates = v.rt.kernel
    .rows("fo_templates")
    .filter((t) => t["assetKind"] === a.kind || t["assetKind"] === null);
  const savePassport = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    for (const field of PASSPORT_FIELDS) {
      const value = formText(f, field);
      if (value !== (a.passport[field] ?? "") || a.passportConflicts.includes(field)) {
        if (!(await run({ op: "passport.update", assetId, field, value }))) return;
      }
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Pill value={a.status} />
        <span className="text-sm text-muted">
          {a.kind} · {a.siteName} · <span className="font-mono">{a.id}</span>
        </span>
      </div>
      <StatusButtons v={v} assetId={assetId} />
      {a.statusConflict && (
        <ConflictNote>
          Concurrent status decisions (
          {a.statusCandidates.map((c) => `${txt(c.v)} by ${c.actor}`).join(", ")}): treated as the
          most restrictive until someone decides with both in view.
        </ConflictNote>
      )}
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        {/* Keyed by the projected values so remote updates refresh the uncontrolled inputs. */}
        <form
          key={JSON.stringify(a.passport)}
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(e) => void savePassport(e)}
          aria-label="Equipment passport"
        >
          {PASSPORT_FIELDS.map((field) =>
            field === "criticality" ? (
              <Select
                key={field}
                label={PASSPORT_LABELS[field]}
                name={field}
                defaultValue={a.passport[field] ?? ""}
              >
                <option value="">—</option>
                {CRITICALITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            ) : (
              <div key={field} className="flex flex-col gap-1">
                <Field
                  label={PASSPORT_LABELS[field]}
                  name={field}
                  defaultValue={a.passport[field] ?? ""}
                  maxLength={500}
                  data-testid={`passport-${field}`}
                />
                {a.passportConflicts.includes(field) && (
                  <ConflictNote>
                    Concurrent values:{" "}
                    {(a.passportCandidates[field] ?? [])
                      .map((c) => `"${c.value}" (${c.actor})`)
                      .join(", ")}
                    . Saving resolves it.
                  </ConflictNote>
                )}
              </div>
            ),
          )}
          <div className="sm:col-span-2">
            <Button type="submit" disabled={busy}>
              Save passport
            </Button>
          </div>
        </form>
        <AssetLabel ws={v.rt.meta.ws} assetId={a.id} name={a.name} />
      </div>
      <ErrorText message={error} />
      <div className="grid gap-4 md:grid-cols-3">
        <section aria-label="Work orders" className="text-sm">
          <h3 className="font-medium">Work orders</h3>
          <ul>
            {a.workOrders.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-2 py-1">
                <RecordLink
                  target={{ type: "workorder", id: w.id }}
                  label={txt(w["title"])}
                  open={v.open}
                />
                <Pill value={txt(w["status"])} />
              </li>
            ))}
          </ul>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const title = formText(new FormData(e.currentTarget), "title");
              void run({
                op: "workorder.create",
                title,
                priority: "normal",
                assetId,
                dueDay: null,
                requiresApproval: false,
              }).then((id) => id && v.open({ type: "workorder", id }));
            }}
          >
            <input
              name="title"
              required
              maxLength={200}
              aria-label="New work order title"
              placeholder="New work order"
              className="min-h-10 flex-1 rounded-md border border-border bg-background px-2"
            />
            <Button type="submit" variant="secondary">
              Create
            </Button>
          </form>
        </section>
        <section aria-label="Inspections" className="text-sm">
          <h3 className="font-medium">Inspections</h3>
          <ul>
            {a.inspections.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2 py-1">
                <RecordLink
                  target={{ type: "inspection", id: i.id }}
                  label={i.title}
                  open={v.open}
                />
                <span className="flex gap-1">
                  <span className="text-xs text-muted">{dayText(i.dueDay)}</span>
                  <Pill value={i.state} />
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap gap-1">
            {templates.map((t) => (
              <Button
                key={t.id}
                variant="secondary"
                onClick={() =>
                  void run({
                    op: "inspection.schedule",
                    assetId,
                    templateId: t.id,
                    dueDay: v.today,
                  }).then((id) => id && v.open({ type: "inspection", id }))
                }
              >
                Inspect: {txt(t["name"])}
              </Button>
            ))}
          </div>
        </section>
        <section aria-label="Incidents" className="text-sm">
          <h3 className="font-medium">Incidents</h3>
          <ul>
            {a.incidents.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2 py-1">
                <RecordLink
                  target={{ type: "incident", id: i.id }}
                  label={txt(i["title"])}
                  open={v.open}
                />
                <Pill value={txt(i["state"])} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
