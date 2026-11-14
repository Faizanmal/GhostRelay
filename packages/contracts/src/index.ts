import createClient, { type Client } from "openapi-fetch";
import type { components, paths } from "./schema";

export type { components, paths } from "./schema";

/** Response shapes generated from the FastAPI OpenAPI document. */
export type ApiLiveness = components["schemas"]["LivenessResponse"];
export type ApiReadiness = components["schemas"]["ReadinessResponse"];
export type ApiInfo = components["schemas"]["InfoResponse"];

export type GhostRelayApiClient = Client<paths>;

export interface ApiClientOptions {
  baseUrl: string;
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export function createApiClient(options: ApiClientOptions): GhostRelayApiClient {
  const timeoutMs = options.timeoutMs ?? 3000;
  const baseFetch = options.fetch ?? fetch;
  return createClient<paths>({
    baseUrl: options.baseUrl,
    fetch: (request: Request) =>
      baseFetch(new Request(request, { signal: AbortSignal.timeout(timeoutMs) })),
  });
}
