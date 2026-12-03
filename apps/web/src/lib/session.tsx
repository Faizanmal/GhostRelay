"use client";
import "./zod-csp";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { hub, setCsrf, type Me } from "./hub";

interface SessionState {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<Me | null>;
}

const SessionContext = createContext<SessionState>({
  me: null,
  loading: true,
  refresh: () => Promise.resolve(null),
});

/** Any failure (401, hub unreachable) is treated as "no session"; pages that need one redirect to /login. */
async function fetchMe(): Promise<Me | null> {
  try {
    return await hub<Me>("/v1/auth/me");
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const apply = useCallback((data: Me | null) => {
    setCsrf(data?.csrf_token ?? null);
    setMe(data);
    setLoading(false);
  }, []);
  const refresh = useCallback(async () => {
    const data = await fetchMe();
    apply(data);
    return data;
  }, [apply]);
  useEffect(() => {
    let active = true;
    void fetchMe().then((data) => {
      if (active) apply(data);
    });
    return () => {
      active = false;
    };
  }, [apply]);
  return (
    <SessionContext.Provider value={{ me, loading, refresh }}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionState {
  return useContext(SessionContext);
}

/** Redirects to /login when there is no session. Returns the session once known. */
export function useRequireSession(): SessionState {
  const state = useSession();
  const router = useRouter();
  useEffect(() => {
    if (!state.loading && !state.me) {
      router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    }
  }, [state.loading, state.me, router]);
  return state;
}
