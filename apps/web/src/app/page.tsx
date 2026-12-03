import Link from "next/link";
import { StatusPanel } from "@/components/status-panel";

const MODULES: { href: string; name: string; detail: string }[] = [
  { href: "/workspaces", name: "Workspaces", detail: "Members, devices, audit history, settings" },
  { href: "/field", name: "FieldOps", detail: "Assets, work orders, inspections, offline sync" },
  { href: "/twin", name: "TwinForge", detail: "Digital twin with SIMULATED telemetry" },
  { href: "/flows", name: "FlowEngine", detail: "Workflows with approval gates" },
  { href: "/mind", name: "GhostMind", detail: "Agent investigations, human approval" },
  { href: "/knowledge", name: "Knowledge Hub", detail: "Documents and cited answers" },
  { href: "/verify", name: "Verify evidence", detail: "Check an evidence pack offline" },
  {
    href: "/lab",
    name: "Blackout Labs",
    detail: "Outage experiments on lab nodes (SIMULATED network)",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-2">
        <p className="text-sm uppercase tracking-widest text-muted">Autonomous Resilience OS</p>
        <h1 className="text-3xl font-semibold">GhostRelay Command Center</h1>
        <p className="text-muted">
          Local-first operations that keep working during outages. What is real, simulated or not
          yet built is listed in the capability matrix in the repository.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/signup"
            className="min-h-10 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            Create an account
          </Link>
          <Link
            href="/login"
            className="min-h-10 rounded-md border border-border px-4 py-2 text-sm hover:bg-border/40"
          >
            Sign in
          </Link>
        </div>
      </header>
      <StatusPanel />
      <section aria-labelledby="modules-heading" className="flex flex-col gap-3">
        <h2 id="modules-heading" className="text-lg font-medium">
          Modules
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {MODULES.map((m) => (
            <li key={m.href}>
              <Link
                href={m.href}
                className="block rounded-lg border border-border bg-panel p-4 hover:bg-border/40"
              >
                <span className="font-medium">{m.name}</span>
                <span className="block text-sm text-muted">{m.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          Layout previews with sample data, labeled SIMULATED:{" "}
          <Link className="text-accent-fg underline" href="/nodes">
            Nodes
          </Link>
          ,{" "}
          <Link className="text-accent-fg underline" href="/incidents">
            Incidents
          </Link>
          ,{" "}
          <Link className="text-accent-fg underline" href="/approvals">
            Approvals
          </Link>
          .
        </p>
      </section>
    </main>
  );
}
