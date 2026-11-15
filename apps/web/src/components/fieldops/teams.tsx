"use client";

import type { FormEvent } from "react";
import { actorName, knownActors } from "@ghostrelay/fieldops";
import { Button, Card, ErrorText, Field, Select } from "@/components/ui";
import { ConflictNote, Empty, formText, txt, useRunner, type ViewProps } from "./common";

export function TeamsView(v: ViewProps) {
  const { run, error, busy } = useRunner(v.rt);
  const k = v.rt.kernel;
  const teams = k.rows("fo_teams");
  const people = knownActors(k);
  const define = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    void run({
      op: "team.define",
      name: formText(f, "name"),
      siteId: formText(f, "siteId") || null,
    }).then((id) => id && form.reset());
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card title="Teams">
        <ul className="flex flex-col gap-4" data-testid="team-list">
          {teams.map((t) => {
            const members = t["memberList"] as string[];
            return (
              <li
                key={t.id}
                className="flex flex-col gap-2 rounded border border-border p-3 text-sm"
              >
                <span className="font-medium">{txt(t["name"])}</span>
                {t["nameConflict"] === true && (
                  <ConflictNote>Concurrent renames; rename again to resolve.</ConflictNote>
                )}
                <ul className="flex flex-wrap gap-2">
                  {members.map((m) => (
                    <li key={m} className="flex items-center gap-1 rounded bg-background px-2 py-1">
                      {actorName(k, m)}
                      <button
                        type="button"
                        aria-label={`Remove ${m}`}
                        className="text-xs text-bad hover:underline"
                        onClick={() =>
                          void run({ op: "team.removeMember", teamId: t.id, member: m })
                        }
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                  {!members.length && <span className="text-xs text-muted">No members.</span>}
                </ul>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const member = formText(new FormData(e.currentTarget), "member");
                    if (member) void run({ op: "team.addMember", teamId: t.id, member });
                  }}
                >
                  <select
                    name="member"
                    aria-label={`Add member to ${txt(t["name"])}`}
                    className="min-h-10 flex-1 rounded-md border border-border bg-background px-2"
                  >
                    {people
                      .filter((p) => !members.includes(p))
                      .map((p) => (
                        <option key={p} value={p}>
                          {actorName(k, p)}
                        </option>
                      ))}
                  </select>
                  <Button type="submit" variant="secondary" disabled={busy}>
                    Add
                  </Button>
                </form>
              </li>
            );
          })}
          {!teams.length && <Empty>No teams yet.</Empty>}
        </ul>
        <ErrorText message={error} />
      </Card>
      <Card title="New team">
        <form className="flex flex-col gap-2" onSubmit={define}>
          <Field label="Team name" name="name" required maxLength={120} />
          <Select label="Site" name="siteId" defaultValue="">
            <option value="">All sites</option>
            {k.rows("rm_sites").map((s) => (
              <option key={s.id} value={s.id}>
                {txt(s["name"])}
              </option>
            ))}
          </Select>
          <Button type="submit" disabled={busy}>
            Create team
          </Button>
        </form>
        <p className="mt-3 text-xs text-muted">
          Membership merges as an observed-remove set: removing someone only removes the additions
          you have seen.
        </p>
      </Card>
    </div>
  );
}
