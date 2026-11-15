"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Badge, Button, Card, ErrorText, Field, Notice, Select } from "@/components/ui";
import { errorMessage, hub, type Resource } from "@/lib/hub";
import { useHub, useWorkspace } from "@/lib/workspace";

interface Onboarding {
  steps: { key: string; title: string; done: boolean }[];
  complete: boolean;
}

const STEP_LINK: Record<string, string> = {
  device: "/devices",
  invite: "/members",
  site: "#resources",
};

export default function OverviewPage() {
  const { workspace, can } = useWorkspace();
  const base = `/w/${workspace.slug}`;
  const [onboarding, onboardingError, reloadOnboarding] = useHub<Onboarding>(
    `/v1/workspaces/${workspace.id}/onboarding`,
  );
  const [resources, resourcesError, reloadResources] = useHub<Resource[]>(
    `/v1/workspaces/${workspace.id}/resources`,
  );
  const [type, setType] = useState<"site" | "zone">("site");
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const sites = resources?.filter((r) => r.type === "site") ?? [];

  async function addResource(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await hub(`/v1/workspaces/${workspace.id}/resources`, {
        method: "POST",
        body: { type, name, parent_id: type === "zone" ? parent || null : null },
      });
      setName("");
      await Promise.all([reloadResources(), reloadOnboarding()]);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card title="Getting started">
        <ErrorText message={onboardingError} />
        {onboarding && (
          <ol className="flex flex-col gap-2" data-testid="onboarding">
            {onboarding.steps.map((step) => (
              <li
                key={step.key}
                className="flex items-center justify-between gap-2 rounded-md border border-border p-3"
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden className={step.done ? "text-ok" : "text-muted"}>
                    {step.done ? "✓" : "○"}
                  </span>
                  <span>{step.title}</span>
                  <span className="sr-only">{step.done ? "(done)" : "(to do)"}</span>
                </span>
                {!step.done && STEP_LINK[step.key] && (
                  <Link
                    className="text-sm text-accent hover:underline"
                    href={`${base}${STEP_LINK[step.key]}`}
                  >
                    Start
                  </Link>
                )}
              </li>
            ))}
          </ol>
        )}
        {onboarding?.complete && <p className="mt-3 text-sm text-ok">Onboarding complete.</p>}
      </Card>

      <Card title="Sites and zones">
        <div id="resources" className="flex flex-col gap-4">
          <ErrorText message={resourcesError} />
          {resources && resources.length === 0 && <Notice>No sites yet.</Notice>}
          {resources && resources.length > 0 && (
            <ul className="flex flex-col gap-1 text-sm">
              {sites.map((site) => (
                <li key={site.id}>
                  <span className="font-medium">{site.name}</span> <Badge>site</Badge>
                  <ul className="ml-4 mt-1 flex flex-col gap-1">
                    {resources
                      .filter((r) => r.parent_id === site.id)
                      .map((zone) => (
                        <li key={zone.id}>
                          {zone.name} <Badge>zone</Badge>
                        </li>
                      ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {can("resources:manage") ? (
            <form
              onSubmit={(e) => void addResource(e)}
              className="flex flex-col gap-3 border-t border-border pt-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Select
                  label="Type"
                  value={type}
                  onChange={(e) => setType(e.target.value as "site" | "zone")}
                >
                  <option value="site">Site</option>
                  <option value="zone" disabled={sites.length === 0}>
                    Zone (inside a site)
                  </option>
                </Select>
                {type === "zone" && (
                  <Select
                    label="Site"
                    value={parent}
                    required
                    onChange={(e) => setParent(e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                )}
              </div>
              <Field
                label="Name"
                name="resource-name"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <ErrorText message={error} />
              <Button type="submit">Add {type}</Button>
            </form>
          ) : (
            <p className="text-xs text-muted">You do not have permission to add sites.</p>
          )}
        </div>
      </Card>
    </div>
  );
}
