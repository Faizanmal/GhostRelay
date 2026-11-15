"use client";

import { useState } from "react";
import { INSPECTION_RESULTS } from "@ghostrelay/kernel/core";
import {
  ITEM_KINDS,
  dueInspections,
  inspectionView,
  type ChecklistEntry,
  type TemplateItem,
} from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import {
  ConflictNote,
  Empty,
  Pill,
  RecordLink,
  SyncMark,
  dayText,
  txt,
  useRunner,
  type ViewProps,
} from "./common";

interface Draft {
  label: string;
  kind: (typeof ITEM_KINDS)[number];
  required: boolean;
  options: string;
  min: string;
  max: string;
}

const blank = (): Draft => ({
  label: "",
  kind: "check",
  required: true,
  options: "",
  min: "",
  max: "",
});

function toItem(d: Draft, i: number): TemplateItem {
  const item: TemplateItem = {
    itemId: `item-${String(i + 1)}`,
    label: d.label.trim(),
    kind: d.kind,
    required: d.required,
  };
  if (d.kind === "choice")
    item.options = d.options
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
  if (d.kind === "number" && d.min.trim()) item.min = Number.parseInt(d.min, 10);
  if (d.kind === "number" && d.max.trim()) item.max = Number.parseInt(d.max, 10);
  return item;
}

function TemplateBuilder(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const [name, setName] = useState("");
  const [assetKind, setAssetKind] = useState("");
  const [everyDays, setEveryDays] = useState("30");
  const [items, setItems] = useState<Draft[]>([blank()]);
  const [templateId, setTemplateId] = useState("");
  const templates = v.rt.kernel.rows("fo_templates");
  const edit = (i: number, patch: Partial<Draft>) =>
    setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const load = (id: string) => {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setName(txt(t["name"]));
    setAssetKind(txt(t["assetKind"]));
    setEveryDays(txt(t["everyDays"]));
    setItems(
      (t["items"] as unknown as TemplateItem[]).map((it) => ({
        label: it.label,
        kind: it.kind,
        required: it.required,
        options: (it.options ?? []).join(", "),
        min: it.min === undefined ? "" : String(it.min),
        max: it.max === undefined ? "" : String(it.max),
      })),
    );
  };
  const save = () => {
    void run({
      op: "template.define",
      ...(templateId ? { templateId } : {}),
      name: name.trim(),
      assetKind: assetKind.trim() || null,
      everyDays: Number.parseInt(everyDays || "0", 10) || 0,
      items: items.filter((d) => d.label.trim()).map(toItem),
    }).then((id) => {
      if (!id) return;
      setTemplateId("");
      setName("");
      setItems([blank()]);
    });
  };
  return (
    <Card title="Checklist templates">
      <div className="flex flex-col gap-2">
        <Select
          label="Edit existing (saves a new version)"
          value={templateId}
          onChange={(e) => load(e.target.value)}
        >
          <option value="">New template</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {txt(t["name"])} v{txt(t["current"])}
            </option>
          ))}
        </Select>
        <Field
          label="Template name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          data-testid="tpl-name"
        />
        <div className="grid grid-cols-2 gap-2">
          <Field
            label="Asset kind (for recurrence)"
            value={assetKind}
            onChange={(e) => setAssetKind(e.target.value)}
            maxLength={60}
            data-testid="tpl-kind"
          />
          <Field
            label="Repeat every (days, 0 = no)"
            type="number"
            min={0}
            max={366}
            value={everyDays}
            onChange={(e) => setEveryDays(e.target.value)}
            data-testid="tpl-every"
          />
        </div>
        <ol className="flex flex-col gap-2">
          {items.map((d, i) => (
            <li
              key={i}
              className="grid gap-1 rounded border border-border p-2 sm:grid-cols-[1fr_7rem_auto]"
              data-testid="tpl-item"
            >
              <input
                aria-label={`Item ${String(i + 1)} label`}
                value={d.label}
                maxLength={200}
                onChange={(e) => edit(i, { label: e.target.value })}
                placeholder="Checklist item"
                className="min-h-10 rounded-md border border-border bg-background px-2 text-sm"
              />
              <select
                aria-label={`Item ${String(i + 1)} kind`}
                value={d.kind}
                onChange={(e) => edit(i, { kind: e.target.value as Draft["kind"] })}
                className="min-h-10 rounded-md border border-border bg-background px-2 text-sm"
              >
                {ITEM_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k === "check" ? "yes / no" : k}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-xs">
                <input
                  type="checkbox"
                  checked={d.required}
                  onChange={(e) => edit(i, { required: e.target.checked })}
                />{" "}
                required
              </label>
              {d.kind === "choice" && (
                <input
                  aria-label={`Item ${String(i + 1)} options`}
                  value={d.options}
                  onChange={(e) => edit(i, { options: e.target.value })}
                  placeholder="options, comma separated"
                  className="min-h-10 rounded-md border border-border bg-background px-2 text-sm sm:col-span-3"
                />
              )}
              {d.kind === "number" && (
                <span className="flex gap-2 sm:col-span-3">
                  <input
                    aria-label={`Item ${String(i + 1)} minimum`}
                    value={d.min}
                    onChange={(e) => edit(i, { min: e.target.value })}
                    placeholder="min"
                    inputMode="numeric"
                    className="min-h-10 w-24 rounded-md border border-border bg-background px-2 text-sm"
                  />
                  <input
                    aria-label={`Item ${String(i + 1)} maximum`}
                    value={d.max}
                    onChange={(e) => edit(i, { max: e.target.value })}
                    placeholder="max"
                    inputMode="numeric"
                    className="min-h-10 w-24 rounded-md border border-border bg-background px-2 text-sm"
                  />
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => setItems((xs) => [...xs, blank()])}
            disabled={items.length >= 50}
          >
            Add item
          </Button>
          {items.length > 1 && (
            <Button variant="secondary" onClick={() => setItems((xs) => xs.slice(0, -1))}>
              Remove last
            </Button>
          )}
          <Button onClick={save} disabled={busy || !name.trim()}>
            Save template
          </Button>
        </div>
        <ErrorText message={error} />
      </div>
    </Card>
  );
}

export function InspectionsView(v: ViewProps) {
  const { run, error } = useRunner(v.rt);
  const k = v.rt.kernel;
  const due = dueInspections(k, v.today, 30);
  const list = k
    .rows("rm_inspections")
    .map((i) => inspectionView(k, i.id))
    .filter((x) => x !== null)
    .sort(
      (a, b) =>
        Number(a.state === "closed") - Number(b.state === "closed") ||
        (a.dueDay ?? 0) - (b.dueDay ?? 0),
    );
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex flex-col gap-6">
        <Card title="Recurring inspections due">
          <ul className="flex flex-col divide-y divide-border text-sm" data-testid="due-list">
            {due.map((d) => (
              <li
                key={`${d.templateId}/${d.assetId}`}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <span>
                  {d.templateName}:{" "}
                  <RecordLink
                    target={{ type: "asset", id: d.assetId }}
                    label={d.assetName}
                    open={v.open}
                  />
                  <span className="text-xs text-muted">
                    {" "}
                    · every {d.everyDays} days ·{" "}
                    {d.nextDue ? `due ${dayText(d.nextDue)}` : "never inspected"}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Pill value={d.status} />
                  {d.openInspectionId ? (
                    <Button
                      variant="secondary"
                      onClick={() => v.open({ type: "inspection", id: d.openInspectionId ?? "" })}
                    >
                      Open
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void run({
                          op: "inspection.schedule",
                          assetId: d.assetId,
                          templateId: d.templateId,
                          dueDay: d.nextDue && d.nextDue > v.today ? d.nextDue : v.today,
                        }).then((id) => id && v.open({ type: "inspection", id }))
                      }
                    >
                      Schedule
                    </Button>
                  )}
                </span>
              </li>
            ))}
            {!due.length && (
              <Empty>
                Nothing due in the next 30 days. Templates with an asset kind and an interval appear
                here.
              </Empty>
            )}
          </ul>
          <ErrorText message={error} />
        </Card>
        <Card title="Inspections">
          <ul
            className="flex flex-col divide-y divide-border text-sm"
            data-testid="inspection-list"
          >
            {list.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex items-center gap-2">
                  <RecordLink
                    target={{ type: "inspection", id: i.id }}
                    label={i.title}
                    open={v.open}
                  />
                  <SyncMark count={v.unsynced.get(`inspection:${i.id}`)} />
                </span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  {i.checklist.length
                    ? `${String(i.checklist.filter((c) => c.candidates.length).length)}/${String(i.checklist.length)} answered`
                    : ""}
                  <span>{dayText(i.dueDay)}</span>
                  {i.result && (
                    <Pill
                      value={i.result === "pass" ? "done" : i.result === "fail" ? "blocked" : "due"}
                      label={i.result}
                    />
                  )}
                  <Pill value={i.state} />
                </span>
              </li>
            ))}
            {!list.length && (
              <Empty>No inspections yet. Schedule one from an asset or the due list.</Empty>
            )}
          </ul>
        </Card>
      </div>
      <TemplateBuilder {...v} />
    </div>
  );
}

function AnswerRow({
  entry,
  closed,
  answer,
}: {
  entry: ChecklistEntry;
  closed: boolean;
  answer: (value: boolean | number | string, note: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const { item } = entry;
  const shown =
    entry.value === null
      ? "—"
      : typeof entry.value === "boolean"
        ? entry.value
          ? "yes"
          : "no"
        : String(entry.value);
  const send = (value: boolean | number | string) => {
    answer(value, note);
    setDraft("");
    setNote("");
  };
  return (
    <li
      className="flex flex-col gap-1 rounded border border-border p-2"
      data-testid={`check-${item.itemId}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {item.label}
          {item.required && <span className="text-bad"> *</span>}
          {item.kind === "number" && (item.min !== undefined || item.max !== undefined) && (
            <span className="text-xs text-muted">
              {" "}
              ({item.min ?? "…"}–{item.max ?? "…"})
            </span>
          )}
        </span>
        <span className="text-sm font-medium" data-testid="answer-value">
          {entry.conflict ? <Pill value="conflict" label="conflicting answers" /> : shown}
        </span>
      </div>
      {entry.conflict && (
        <ConflictNote>
          {entry.candidates.map((c) => `${String(c.value)} (${c.actor})`).join(" vs ")}. Answer
          again to resolve.
        </ConflictNote>
      )}
      {entry.note && !entry.conflict && <p className="text-xs text-muted">{entry.note}</p>}
      {!closed && (
        <div className="flex flex-wrap items-center gap-2">
          {item.kind === "check" && (
            <>
              <Button variant="secondary" onClick={() => send(true)}>
                Yes
              </Button>
              <Button variant="secondary" onClick={() => send(false)}>
                No
              </Button>
            </>
          )}
          {item.kind === "choice" &&
            (item.options ?? []).map((o) => (
              <Button key={o} variant="secondary" onClick={() => send(o)}>
                {o}
              </Button>
            ))}
          {(item.kind === "number" || item.kind === "text") && (
            <>
              <input
                aria-label={`${item.label} answer`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                inputMode={item.kind === "number" ? "numeric" : "text"}
                className="min-h-10 w-36 rounded-md border border-border bg-background px-2 text-sm"
              />
              <Button
                variant="secondary"
                disabled={!draft.trim()}
                onClick={() =>
                  send(item.kind === "number" ? Number.parseInt(draft, 10) : draft.trim())
                }
              >
                Save
              </Button>
            </>
          )}
          <input
            aria-label={`${item.label} note`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="note (optional)"
            maxLength={500}
            className="min-h-10 min-w-32 flex-1 rounded-md border border-border bg-background px-2 text-xs"
          />
        </div>
      )}
    </li>
  );
}

export function InspectionDetail({ v, id }: { v: ViewProps; id: string }) {
  const { run, error, busy } = useRunner(v.rt);
  const [basis, setBasis] = useState("");
  const [finding, setFinding] = useState("");
  const [severity, setSeverity] = useState("3");
  const k = v.rt.kernel;
  const i = inspectionView(k, id);
  if (!i) return <Empty>This inspection is not in the local ledger yet.</Empty>;
  const closed = i.state === "closed";
  const answered = i.checklist.filter((c) => c.candidates.length).length;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Pill value={i.state} />
        {i.result && (
          <Pill value={i.result === "pass" ? "done" : "blocked"} label={`result: ${i.result}`} />
        )}
        <span className="text-muted">due {dayText(i.dueDay)}</span>
        <RecordLink
          target={{ type: "asset", id: i.assetId }}
          label={`asset: ${txt(k.get("rm_assets", i.assetId)?.["name"]) || i.assetId}`}
          open={v.open}
        />
        {i.templateId && (
          <span className="text-xs text-muted">
            template {txt(k.get("fo_templates", i.templateId)?.["name"])} v
            {String(i.templateVersion)}
          </span>
        )}
      </div>
      {i.templateMissing && (
        <ConflictNote>
          The checklist template version was not available when this was scheduled.
        </ConflictNote>
      )}
      {i.closedIncomplete && (
        <ConflictNote>
          Closed concurrently while required answers were missing or conflicting.
        </ConflictNote>
      )}
      {i.state === "disputed" && (
        <ConflictNote>
          Concurrent different results: close-out is blocked until a result is decided with both in
          view.
        </ConflictNote>
      )}
      {i.checklist.length > 0 && (
        <section aria-label="Checklist" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            Checklist ({answered}/{i.checklist.length})
            {i.missingRequired.length > 0 && (
              <span className="text-xs text-warn"> · {i.missingRequired.length} required open</span>
            )}
          </h3>
          <ol className="flex flex-col gap-2">
            {i.checklist.map((entry) => (
              <AnswerRow
                key={entry.item.itemId}
                entry={entry}
                closed={closed}
                answer={(value, note) =>
                  void run({
                    op: "inspection.answer",
                    inspectionId: id,
                    itemId: entry.item.itemId,
                    value,
                    note,
                  })
                }
              />
            ))}
          </ol>
        </section>
      )}
      <section aria-label="Findings" className="flex flex-col gap-2 text-sm">
        <h3 className="font-medium">Findings</h3>
        <ul>
          {i.findings.map((f) => (
            <li key={f.findingId}>
              <Pill
                value={f.severity >= 4 ? "critical" : f.severity >= 3 ? "high" : "normal"}
                label={`sev ${String(f.severity)}`}
              />{" "}
              {f.text} <span className="text-xs text-muted">({f.by})</span>
            </li>
          ))}
        </ul>
        {!closed && (
          <div className="flex flex-wrap items-end gap-2">
            <input
              aria-label="Finding"
              value={finding}
              onChange={(e) => setFinding(e.target.value)}
              maxLength={1000}
              placeholder="Describe a finding"
              className="min-h-10 min-w-48 flex-1 rounded-md border border-border bg-background px-2"
            />
            <select
              aria-label="Finding severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="min-h-10 rounded-md border border-border bg-background px-2"
            >
              {[1, 2, 3, 4, 5].map((s) => (
                <option key={s} value={s}>
                  severity {s}
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              disabled={!finding.trim() || busy}
              onClick={() =>
                void run({
                  op: "inspection.finding",
                  inspectionId: id,
                  severity: Number(severity),
                  text: finding.trim(),
                }).then((r) => r && setFinding(""))
              }
            >
              Record finding
            </Button>
          </div>
        )}
      </section>
      {!closed && (
        <section aria-label="Decision" className="flex flex-col gap-2 text-sm">
          <h3 className="font-medium">Result (supervisor)</h3>
          <div className="flex flex-wrap items-end gap-2">
            <input
              aria-label="Basis"
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              maxLength={500}
              placeholder="Basis for the decision"
              className="min-h-10 min-w-48 flex-1 rounded-md border border-border bg-background px-2"
            />
            {INSPECTION_RESULTS.map((r) => (
              <Button
                key={r}
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void run({ op: "inspection.decide", inspectionId: id, result: r, basis })
                }
              >
                {r}
              </Button>
            ))}
            <Button
              disabled={busy || i.state !== "decided"}
              onClick={() => void run({ op: "inspection.close", inspectionId: id })}
            >
              Close inspection
            </Button>
          </div>
          {i.state === "decided" &&
            (i.missingRequired.length > 0 || i.answerConflicts.length > 0) && (
              <p className="text-xs text-warn">
                Closing needs every required item answered and no conflicting answers.
              </p>
            )}
          {i.result === "fail" && (
            <Button
              variant="secondary"
              onClick={() =>
                void run({
                  op: "workorder.create",
                  title: `Corrective action: ${i.title}`,
                  description: i.findings.map((f) => `- ${f.text}`).join("\n"),
                  priority: "high",
                  assetId: i.assetId,
                  dueDay: null,
                  requiresApproval: true,
                  origin: { type: "inspection", id },
                }).then((woId) => woId && v.open({ type: "workorder", id: woId }))
              }
            >
              Create corrective work order
            </Button>
          )}
        </section>
      )}
      {i.rejected.length > 0 && (
        <ul className="text-xs text-bad">
          {i.rejected.map((r) => (
            <li key={txt(r["event"])}>rejected: {txt(r["reason"])}</li>
          ))}
        </ul>
      )}
      <ErrorText message={error} />
    </div>
  );
}
