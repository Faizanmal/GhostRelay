import { StatusPanel } from "@/components/status-panel";

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-2">
        <p className="text-sm uppercase tracking-widest text-muted">Autonomous Resilience OS</p>
        <h1 className="text-3xl font-semibold">GhostRelay Command Center</h1>
        <p className="text-muted">
          Infrastructure foundation. Product modules are not implemented yet; see the capability
          matrix in the repository.
        </p>
      </header>
      <StatusPanel />
    </main>
  );
}
