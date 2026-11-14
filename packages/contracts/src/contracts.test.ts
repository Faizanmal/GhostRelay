import { describe, expect, it } from "vitest";
import openapi from "../openapi.json";
import { createApiClient } from "./index";

describe("generated OpenAPI contract", () => {
  it("documents the health, readiness and info operations", () => {
    expect(Object.keys(openapi.paths).sort()).toEqual(["/health", "/ready", "/v1/info"]);
    expect(openapi.paths["/ready"].get.operationId).toBe("getReadiness");
  });

  it("exposes the same dependency states as the shared domain schema", () => {
    const states = openapi.components.schemas.DependencyState.enum;
    expect([...states].sort()).toEqual(["degraded", "disabled", "down", "up"]);
  });
});

describe("createApiClient", () => {
  it("calls the typed endpoint and returns the parsed body", async () => {
    const seen: string[] = [];
    const client = createApiClient({
      baseUrl: "http://api.test",
      fetch: ((input: Request) => {
        seen.push(input.url);
        return Promise.resolve(
          Response.json({ status: "ok", service: "ghostrelay-api", version: "0.1.0" }),
        );
      }) as unknown as typeof fetch,
    });
    const { data, response } = await client.GET("/health");
    expect(response.status).toBe(200);
    expect(data?.service).toBe("ghostrelay-api");
    expect(seen).toEqual(["http://api.test/health"]);
  });
});
