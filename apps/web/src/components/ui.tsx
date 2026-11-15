"use client";

import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";

export function Card({
  title,
  children,
  actions,
}: {
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-panel p-4 sm:p-5">
      {(title ?? actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-lg font-medium">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" }) {
  const styles = {
    primary: "bg-accent text-black hover:opacity-90",
    secondary: "border border-border hover:bg-border/40",
    danger: "border border-bad text-bad hover:bg-bad/10",
  }[variant];
  return (
    <button
      className={`min-h-10 rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 ${styles} ${className}`}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string | undefined }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      <input
        className="min-h-10 rounded-md border border-border bg-background px-3 py-2 text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        {...props}
      />
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export function Select({
  label,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span>{label}</span>
      <select
        className="min-h-10 rounded-md border border-border bg-background px-3 py-2 text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        {...props}
      >
        {children}
      </select>
    </label>
  );
}

const BADGE: Record<string, string> = {
  trusted: "border-ok text-ok",
  active: "border-ok text-ok",
  pending: "border-warn text-warn",
  suspended: "border-warn text-warn",
  expired: "border-muted text-muted",
  revoked: "border-bad text-bad",
  denied: "border-bad text-bad",
  accepted: "border-ok text-ok",
};

export function Badge({ children, tone }: { children: ReactNode; tone?: string | undefined }) {
  const key = tone ?? (typeof children === "string" ? children : "");
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-xs ${BADGE[key] ?? "border-border text-muted"}`}
    >
      {children}
    </span>
  );
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-bad">
      {message}
    </p>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-border bg-background/60 p-3 text-sm text-muted">
      {children}
    </p>
  );
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}
