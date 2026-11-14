import {
  aggregateReadiness,
  type DependencyStatus,
  type ReadinessResponse,
} from "@ghostrelay/domain";
import { createApiClient } from "@ghostrelay/contracts";
import { getEnv } from "./env";

export const WEB_VERSION = "0.1.0";

export interface WebReadiness extends ReadinessResponse {
  upstream: "ready" | "not_ready" | "unreachable";
}

/**
 * Readiness of the web app. The web app can serve while the hub API is down (local-first), so an
 * unreachable API is reported as `degraded` but does not make the web app not_ready.
 */
export async function checkReadiness(fetchImpl: typeof fetch = fetch): Promise<WebReadiness> {
  const env = getEnv();
  const client = createApiClient({
    baseUrl: env.GR_API_BASE_URL,
    timeoutMs: env.GR_API_TIMEOUT_MS,
    fetch: fetchImpl,
  });
  const started = performance.now();
  let upstream: WebReadiness["upstream"] = "unreachable";
  let dependency: DependencyStatus;
  try {
    const { response } = await client.GET("/ready");
    upstream = response.ok ? "ready" : "not_ready";
    dependency = {
      name: "hub-api",
      state: response.ok ? "up" : "degraded",
      capability: "EXPERIMENTAL",
      latencyMs: Math.round(performance.now() - started),
      detail: response.ok ? undefined : `API reported not ready (HTTP ${String(response.status)})`,
    };
  } catch (error) {
    dependency = {
      name: "hub-api",
      state: "degraded",
      capability: "EXPERIMENTAL",
      detail: `unreachable (${error instanceof Error ? error.name : "error"})`,
    };
  }
  const dependencies = [dependency];
  return {
    status: aggregateReadiness(dependencies),
    service: env.GR_SERVICE_NAME,
    version: WEB_VERSION,
    profile: env.GR_ENV,
    dependencies,
    upstream,
  };
}
