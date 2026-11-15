"use client";

import { useParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { errorMessage, hub, type WorkspaceDetail } from "./hub";
import { useRequireSession } from "./session";

interface WorkspaceState {
  workspace: WorkspaceDetail | null;
  error: string | null;
  reload: () => Promise<void>;
  can: (permission: string) => boolean;
}

interface Loaded {
  workspace: WorkspaceDetail | null;
  error: string | null;
}

const WorkspaceContext = createContext<WorkspaceState | null>(null);

/** Resolves /w/[slug] to a workspace the signed-in user belongs to. Unknown slugs render "not found". */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { slug } = useParams<{ slug: string }>();
  const { me } = useRequireSession();
  const [state, setState] = useState<Loaded>({ workspace: null, error: null });
  const summary = me?.workspaces.find((w) => w.slug === slug);

  const fetchWorkspace = useCallback(async (): Promise<Loaded> => {
    if (!me) return { workspace: null, error: null };
    if (!summary)
      return { workspace: null, error: "Workspace not found, or you are not a member." };
    try {
      return { workspace: await hub<WorkspaceDetail>(`/v1/workspaces/${summary.id}`), error: null };
    } catch (e) {
      return { workspace: null, error: errorMessage(e) };
    }
  }, [me, summary]);

  const reload = useCallback(async () => {
    setState(await fetchWorkspace());
  }, [fetchWorkspace]);

  useEffect(() => {
    let active = true;
    void fetchWorkspace().then((loaded) => {
      if (active) setState(loaded);
    });
    return () => {
      active = false;
    };
  }, [fetchWorkspace]);

  const { workspace, error } = state;
  const can = useCallback(
    (permission: string) => workspace?.my_permissions.includes(permission) ?? false,
    [workspace],
  );
  return (
    <WorkspaceContext.Provider value={{ workspace, error, reload, can }}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace(): WorkspaceState & { workspace: WorkspaceDetail } {
  const state = useContext(WorkspaceContext);
  if (!state?.workspace)
    throw new Error("useWorkspace must be used inside a loaded WorkspaceProvider");
  return state as WorkspaceState & { workspace: WorkspaceDetail };
}

export function useWorkspaceState(): WorkspaceState {
  const state = useContext(WorkspaceContext);
  if (!state) throw new Error("useWorkspaceState must be used inside WorkspaceProvider");
  return state;
}

type Result<T> = { data: T; error: null } | { data: null; error: string };

async function fetchResult<T>(path: string): Promise<Result<T>> {
  try {
    return { data: await hub<T>(path), error: null };
  } catch (e) {
    return { data: null, error: errorMessage(e) };
  }
}

/** Small data loader: returns [data, error, reload]. A failed reload keeps the last good data. */
export function useHub<T>(path: string | null): [T | null, string | null, () => Promise<void>] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apply = useCallback((result: Result<T>) => {
    if (result.error === null) setData(result.data);
    setError(result.error);
  }, []);
  const load = useCallback(async () => {
    if (path) apply(await fetchResult<T>(path));
  }, [path, apply]);
  useEffect(() => {
    if (!path) return undefined;
    let active = true;
    void fetchResult<T>(path).then((result) => {
      if (active) apply(result);
    });
    return () => {
      active = false;
    };
  }, [path, apply]);
  return [data, error, load];
}
