import Link from "next/link";
import { StatusPanel } from "@/components/status-panel";

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-2">
        <p className="text-sm uppercase tracking-widest text-muted">Autonomous Resilience OS</p>
        <h1 className="text-3xl font-semibold">GhostRelay Command Center</h1>
        <p className="text-muted">
          Identity, workspaces and device trust are available. Other product modules are not
          implemented yet; see the capability matrix in the repository.
        </p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link
            href="/signup"
            className="min-h-10 rounded-md bg-accent px-4 py-2 text-sm font-medium text-black hover:opacity-90"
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
    </main>
  );
}
