"use client";

import { useState, type FormEvent } from "react";
import { Badge, Button, Card, ErrorText, Field, Notice, Select, formatTime } from "@/components/ui";
import {
  errorMessage,
  hub,
  type Invitation,
  type Member,
  type Resource,
  type Role,
} from "@/lib/hub";
import { useSession } from "@/lib/session";
import { useHub, useWorkspace } from "@/lib/workspace";

interface InviteResponse {
  invitation_id: string;
  accept_path: string;
  expires_at: string;
}

function ScopeSelect({
  resources,
  value,
  onChange,
}: {
  resources: Resource[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Select label="Scope" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Whole workspace</option>
      {resources.map((r) => (
        <option key={r.id} value={r.id}>
          {r.type}: {r.name}
        </option>
      ))}
    </Select>
  );
}

export default function MembersPage() {
  const { workspace, can } = useWorkspace();
  const { me } = useSession();
  const wsId = workspace.id;
  const [members, membersError, reloadMembers] = useHub<Member[]>(`/v1/workspaces/${wsId}/members`);
  const [roles] = useHub<Role[]>(`/v1/workspaces/${wsId}/roles`);
  const [resources] = useHub<Resource[]>(`/v1/workspaces/${wsId}/resources`);
  const [invitations, invitationsError, reloadInvitations] = useHub<Invitation[]>(
    can("members:invite") ? `/v1/workspaces/${wsId}/invitations` : null,
  );
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("field");
  const [scope, setScope] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bindingFor, setBindingFor] = useState<string | null>(null);
  const [bindingRole, setBindingRole] = useState("viewer");
  const [bindingScope, setBindingScope] = useState("");
  const manage = can("members:manage");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const invite = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const res = await hub<InviteResponse>(`/v1/workspaces/${wsId}/invitations`, {
        method: "POST",
        body: { email, role, resource_id: scope || null },
      });
      setLink(`${window.location.origin}${res.accept_path}`);
      setCopied(false);
      setEmail("");
      await reloadInvitations();
    });
  };

  async function copy() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    setCopied(true);
  }

  const memberAction = (m: Member, action: "suspend" | "activate" | "remove") =>
    run(async () => {
      if (action === "remove") {
        if (!window.confirm(`Remove ${m.display_name} from ${workspace.name}?`)) return;
        await hub(`/v1/workspaces/${wsId}/members/${m.membership_id}`, { method: "DELETE" });
      } else {
        await hub(`/v1/workspaces/${wsId}/members/${m.membership_id}`, {
          method: "PATCH",
          body: { status: action === "suspend" ? "suspended" : "active" },
        });
      }
      await reloadMembers();
    });

  const addBinding = (m: Member) =>
    run(async () => {
      await hub(`/v1/workspaces/${wsId}/members/${m.membership_id}/bindings`, {
        method: "POST",
        body: { role: bindingRole, resource_id: bindingScope || null },
      });
      setBindingFor(null);
      await reloadMembers();
    });

  const removeBinding = (bindingId: string) =>
    run(async () => {
      await hub(`/v1/workspaces/${wsId}/bindings/${bindingId}`, { method: "DELETE" });
      await reloadMembers();
    });

  const revokeInvitation = (inv: Invitation) =>
    run(async () => {
      await hub(`/v1/workspaces/${wsId}/invitations/${inv.id}`, { method: "DELETE" });
      await reloadInvitations();
    });

  const roleOptions = (roles ?? []).map((r) => (
    <option key={r.key} value={r.key}>
      {r.name}
    </option>
  ));

  return (
    <div className="flex flex-col gap-6">
      <ErrorText message={error} />
      {can("members:invite") && (
        <Card title="Invite a teammate">
          <form onSubmit={invite} className="flex flex-col gap-3">
            <div className="grid gap-3 md:grid-cols-3">
              <Field
                label="Email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Select label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
                {roleOptions}
              </Select>
              <ScopeSelect resources={resources ?? []} value={scope} onChange={setScope} />
            </div>
            <div>
              <Button type="submit" disabled={busy}>
                Create invitation
              </Button>
            </div>
          </form>
          {link && (
            <div
              className="mt-4 flex flex-col gap-2 rounded-md border border-border p-3"
              data-testid="invite-link"
            >
              <p className="text-sm">
                Share this single-use link with the invitee. Email delivery is not implemented.
              </p>
              <code className="break-all text-xs" data-testid="invite-url">
                {link}
              </code>
              <div>
                <Button variant="secondary" onClick={() => void copy()}>
                  {copied ? "Copied" : "Copy link"}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <Card title="Members">
        <ErrorText message={membersError} />
        <ul className="flex flex-col divide-y divide-border">
          {members?.map((m) => (
            <li key={m.membership_id} className="flex flex-col gap-2 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{m.display_name}</span>
                    <Badge>{m.status}</Badge>
                    {m.user_id === me?.user.id && (
                      <span className="text-xs text-accent-fg">you</span>
                    )}
                  </span>
                  <span className="text-xs text-muted">{m.email}</span>
                  <span className="flex flex-wrap gap-1">
                    {m.bindings.map((b) => (
                      <span
                        key={b.binding_id}
                        className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs"
                      >
                        {b.role_name}
                        {b.resource_name ? ` @ ${b.resource_name}` : ""}
                        {manage && (
                          <button
                            type="button"
                            aria-label={`Remove ${b.role_name} binding`}
                            className="text-muted hover:text-bad"
                            onClick={() => void removeBinding(b.binding_id)}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </span>
                </div>
                {manage && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      onClick={() =>
                        setBindingFor(bindingFor === m.membership_id ? null : m.membership_id)
                      }
                    >
                      Add role
                    </Button>
                    {m.status === "active" ? (
                      <Button
                        variant="secondary"
                        onClick={() => void memberAction(m, "suspend")}
                        disabled={busy}
                      >
                        Suspend
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={() => void memberAction(m, "activate")}
                        disabled={busy}
                      >
                        Reactivate
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      onClick={() => void memberAction(m, "remove")}
                      disabled={busy}
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </div>
              {bindingFor === m.membership_id && (
                <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-3 sm:items-end">
                  <Select
                    label="Role"
                    value={bindingRole}
                    onChange={(e) => setBindingRole(e.target.value)}
                  >
                    {roleOptions}
                  </Select>
                  <ScopeSelect
                    resources={resources ?? []}
                    value={bindingScope}
                    onChange={setBindingScope}
                  />
                  <Button onClick={() => void addBinding(m)} disabled={busy}>
                    Grant role
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>

      {can("members:invite") && (
        <Card title="Invitations">
          <ErrorText message={invitationsError} />
          {invitations?.length === 0 && <Notice>No invitations.</Notice>}
          <ul className="flex flex-col divide-y divide-border">
            {invitations?.map((inv) => (
              <li
                key={inv.id}
                className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{inv.email}</span>
                    <Badge>{inv.state}</Badge>
                    <span className="text-xs text-muted">{inv.role}</span>
                  </span>
                  <span className="text-xs text-muted">Expires {formatTime(inv.expires_at)}</span>
                </div>
                {inv.state === "pending" && (
                  <Button
                    variant="danger"
                    onClick={() => void revokeInvitation(inv)}
                    disabled={busy}
                  >
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {roles && (
        <Card title="Roles">
          <ul className="grid gap-3 md:grid-cols-2">
            {roles.map((r) => (
              <li key={r.key} className="rounded-md border border-border p-3">
                <p className="font-medium">{r.name}</p>
                <p className="text-xs text-muted">{r.description}</p>
                <p className="mt-2 text-xs text-muted">{r.permissions.join(", ")}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
