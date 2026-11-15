"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Button, Card, ErrorText, Field } from "@/components/ui";
import { errorMessage, hub } from "@/lib/hub";
import { safeNext } from "@/lib/nav";
import { useSession } from "@/lib/session";

interface AuthConfig {
  signup_enabled: boolean;
  oidc_enabled: boolean;
  password_min_length: number;
}

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const { me, refresh } = useSession();
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    hub<AuthConfig>("/v1/auth/config").then(setConfig, (e: unknown) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    if (me) router.replace(next);
  }, [me, next, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = {
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      };
      if (mode === "signup") body["display_name"] = String(form.get("display_name") ?? "");
      await hub(mode === "signup" ? "/v1/auth/signup" : "/v1/auth/login", { method: "POST", body });
      await refresh();
      router.replace(next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const title = mode === "signup" ? "Create your account" : "Sign in";
  const signupClosed = mode === "signup" && config?.signup_enabled === false;
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-4 py-10">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <Card>
        {signupClosed ? (
          <p className="text-sm text-muted">
            Self-service signup is disabled on this hub. Ask an administrator for an invitation.
          </p>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
            {mode === "signup" && (
              <Field
                label="Display name"
                name="display_name"
                required
                maxLength={120}
                autoComplete="name"
              />
            )}
            <Field label="Email" name="email" type="email" required autoComplete="email" />
            <Field
              label="Password"
              name="password"
              type="password"
              required
              minLength={mode === "signup" ? (config?.password_min_length ?? 12) : 1}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              hint={
                mode === "signup"
                  ? `At least ${config?.password_min_length ?? 12} characters.`
                  : undefined
              }
            />
            <ErrorText message={error} />
            <Button type="submit" disabled={busy}>
              {busy ? "Please wait…" : title}
            </Button>
          </form>
        )}
        {config?.oidc_enabled && (
          <div className="mt-4 border-t border-border pt-4">
            <a
              href={`/hub/v1/auth/oidc/login?next=${encodeURIComponent(next)}`}
              className="flex min-h-10 items-center justify-center rounded-md border border-border px-3 py-2 text-sm hover:bg-border/40"
            >
              Continue with single sign-on{" "}
              <span className="ml-2 text-xs text-warn">(experimental)</span>
            </a>
          </div>
        )}
      </Card>
      <p className="text-sm text-muted">
        {mode === "signup" ? (
          <>
            Already have an account?{" "}
            <Link
              className="text-accent hover:underline"
              href={`/login?next=${encodeURIComponent(next)}`}
            >
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{" "}
            <Link
              className="text-accent hover:underline"
              href={`/signup?next=${encodeURIComponent(next)}`}
            >
              Create an account
            </Link>
          </>
        )}
      </p>
      <p className="text-xs text-muted">
        Password reset and email verification are not implemented yet.
      </p>
    </main>
  );
}
