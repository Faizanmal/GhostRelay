"use client";

/** Browser client for the hub API via the same-origin /hub proxy. Adds the CSRF header to unsafe calls. */

export class HubError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
    readonly detail: string | undefined,
  ) {
    super(detail ?? title);
    this.name = "HubError";
  }
}

let csrfToken: string | null = null;

export function setCsrf(token: string | null): void {
  csrfToken = token;
}

export async function hub<T>(
  path: string,
  init: { method?: string; body?: unknown; headers?: HeadersInit } = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type"))
    headers.set("content-type", "application/json");
  if (method !== "GET" && csrfToken) headers.set("x-gr-csrf", csrfToken);
  const response = await fetch(`/hub${path}`, {
    method,
    headers,
    body:
      init.body === undefined
        ? null
        : typeof init.body === "string"
          ? init.body
          : JSON.stringify(init.body),
    cache: "no-store",
    credentials: "same-origin",
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const problem = (data ?? {}) as { title?: string; detail?: string };
    throw new HubError(response.status, problem.title ?? response.statusText, problem.detail);
  }
  return data as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof HubError) return error.detail ?? error.title;
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}

export interface Me {
  user: { id: string; email: string; display_name: string; has_password: boolean };
  session_id: string;
  csrf_token: string;
  workspaces: { id: string; slug: string; name: string }[];
}

export interface WorkspaceDetail {
  id: string;
  slug: string;
  name: string;
  offline_grant_ttl_seconds: number;
  revocation_epoch: number;
  my_roles: string[];
  my_permissions: string[];
  my_scoped_permissions: string[];
}

export interface Resource {
  id: string;
  type: "site" | "zone";
  name: string;
  parent_id: string | null;
}

export interface Device {
  id: string;
  user_id: string;
  owner_name: string;
  name: string;
  platform: string;
  key_storage: string;
  status: "pending" | "trusted" | "suspended" | "revoked";
  sas: string | null;
  enrolled_at: string;
  approved_at: string | null;
  suspended_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  last_seen_at: string | null;
  public_key: string | null;
}

export interface Grant {
  id: string;
  device_id: string;
  device_name: string;
  user_id: string;
  capabilities: string[];
  issued_at: string;
  expires_at: string;
  revoked_at: string | null;
  revoked_reason: string | null;
  state: "active" | "expired" | "revoked";
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string;
  is_system: boolean;
  permissions: string[];
}

export interface Member {
  membership_id: string;
  user_id: string;
  status: "active" | "suspended";
  created_at: string;
  email: string;
  display_name: string;
  bindings: {
    binding_id: string;
    role: string;
    role_name: string;
    resource_id: string | null;
    resource_name: string | null;
  }[];
}

export interface Invitation {
  id: string;
  email: string;
  role: string;
  resource_id: string | null;
  created_at: string;
  expires_at: string;
  state: "pending" | "accepted" | "revoked" | "expired";
}

export interface SignedDocument {
  token: string;
  payload: Record<string, unknown>;
}

export interface WorkspaceKey {
  kid: string;
  alg: "Ed25519";
  public_key: string;
}
