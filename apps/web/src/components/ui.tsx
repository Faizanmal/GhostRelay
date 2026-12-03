"use client";

import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import React from "react";

/* ============================================================================
   Button: Primary, secondary, danger variants with consistent sizing
   ============================================================================ */
export function Button({
  variant = "primary",
  size = "md",
  disabled,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
  size?: "sm" | "md" | "lg";
}) {
  const variantStyles = {
    primary: "bg-accent text-white hover:bg-accent-600 active:bg-accent-600",
    secondary: "border border-border bg-transparent hover:bg-border/40 text-foreground",
    danger: "border border-bad text-bad hover:bg-bad/10 active:bg-bad/20",
    ghost: "text-foreground hover:bg-border/20 active:bg-border/40",
  }[variant];

  const sizeStyles = {
    sm: "px-2 py-1 text-xs h-8 min-w-8",
    md: "px-3 py-2 text-sm h-10 min-w-10",
    lg: "px-4 py-3 text-base h-12 min-w-12",
  }[size];

  return (
    <button
      disabled={disabled}
      className={`
        rounded-md font-medium
        transition-all duration-150 ease-in-out
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent
        disabled:opacity-50 disabled:cursor-not-allowed
        ${variantStyles} ${sizeStyles} ${className}
      `}
      {...props}
    />
  );
}

/* ============================================================================
   Field: Text input with label, hint, and validation
   ============================================================================ */
export function Field({
  label,
  hint,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      <input
        className={`
          h-10 rounded-md border bg-background px-3 py-2
          text-foreground placeholder-muted
          transition-colors duration-150
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent
          ${error ? "border-bad" : "border-border hover:border-border/80"}
          ${props.disabled ? "opacity-50 cursor-not-allowed" : ""}
        `}
        {...props}
      />
      {error && <span className="text-xs text-bad">{error}</span>}
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

/* ============================================================================
   Textarea: Multi-line text input
   ============================================================================ */
export function Textarea({
  label,
  hint,
  error,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      <textarea
        className={`
          rounded-md border bg-background px-3 py-2
          text-foreground placeholder-muted resize-none
          transition-colors duration-150
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent
          ${error ? "border-bad" : "border-border hover:border-border/80"}
          ${props.disabled ? "opacity-50 cursor-not-allowed" : ""}
        `}
        {...props}
      />
      {error && <span className="text-xs text-bad">{error}</span>}
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

/* ============================================================================
   Select: Dropdown with label and hint
   ============================================================================ */
export function Select({
  label,
  hint,
  error,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      <select
        className={`
          h-10 rounded-md border bg-background px-3 py-2
          text-foreground
          transition-colors duration-150
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent
          ${error ? "border-bad" : "border-border hover:border-border/80"}
          ${props.disabled ? "opacity-50 cursor-not-allowed" : ""}
        `}
        {...props}
      >
        {children}
      </select>
      {error && <span className="text-xs text-bad">{error}</span>}
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

/* ============================================================================
   Card: Container for grouped content
   ============================================================================ */
export function Card({
  title,
  children,
  actions,
  compact,
}: {
  title?: string | ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
}) {
  return (
    <section
      className={`
      rounded-lg border border-border bg-panel
      ${compact ? "p-3" : "p-4 sm:p-5"}
    `}
    >
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {actions && <div className="flex gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/* ============================================================================
   Badge: Status indicator with semantic color
   ============================================================================ */
const BADGE_COLORS: Record<string, string> = {
  ok: "border-ok text-ok bg-ok/10",
  active: "border-ok text-ok bg-ok/10",
  warn: "border-warn text-warn bg-warn/10",
  pending: "border-warn text-warn bg-warn/10",
  bad: "border-bad text-bad bg-bad/10",
  error: "border-bad text-bad bg-bad/10",
  revoked: "border-bad text-bad bg-bad/10",
  info: "border-info text-info bg-info/10",
  accepted: "border-ok text-ok bg-ok/10",
  rejected: "border-bad text-bad bg-bad/10",
};

export function Badge({ children, tone }: { children: ReactNode; tone?: string | undefined }) {
  const key = tone ?? (typeof children === "string" ? children : "");
  const colorClass = BADGE_COLORS[key] ?? "border-border text-muted bg-border/20";
  return (
    <span
      className={`
      inline-block rounded-full border px-2.5 py-1 text-xs font-medium
      transition-colors duration-150
      ${colorClass}
    `}
    >
      {children}
    </span>
  );
}

/* ============================================================================
   Notice: Informational, warning, or error message
   ============================================================================ */
export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warn" | "error";
}) {
  const toneStyles = {
    info: "border-info/40 bg-info/5 text-info",
    warn: "border-warn/40 bg-warn/5 text-warn",
    error: "border-bad/40 bg-bad/5 text-bad",
  }[tone];

  return (
    <div
      className={`
      rounded-md border px-3 py-2 text-sm
      ${toneStyles}
    `}
    >
      {children}
    </div>
  );
}

/* ============================================================================
   ErrorText: Display form or action errors
   ============================================================================ */
export function ErrorText({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-md bg-bad/10 border border-bad/40 px-3 py-2 text-sm text-bad"
    >
      {message}
    </p>
  );
}

/* ============================================================================
   Loading spinner
   ============================================================================ */
export function Spinner({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sizeClass = {
    sm: "w-4 h-4",
    md: "w-6 h-6",
    lg: "w-8 h-8",
  }[size];

  return (
    <div className={`${sizeClass} animate-spin`}>
      <svg className="w-full h-full" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <circle cx="12" cy="12" r="10" strokeWidth="2" strokeOpacity="0.2" />
        <path
          d="M22 12c0-5.523-4.477-10-10-10"
          strokeWidth="2"
          strokeLinecap="round"
          strokeOpacity="0.8"
        />
      </svg>
    </div>
  );
}

/* ============================================================================
   Status indicator dot
   ============================================================================ */
export function StatusDot({ status }: { status: "ok" | "warn" | "error" | "pending" | "unknown" }) {
  const statusColors = {
    ok: "bg-ok",
    warn: "bg-warn",
    error: "bg-bad",
    pending: "bg-warn/50",
    unknown: "bg-muted/30",
  }[status];

  return (
    <div
      className={`
      w-2 h-2 rounded-full ${statusColors}
      animate-pulse duration-2000
    `}
      aria-label={`Status: ${status}`}
    />
  );
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}
