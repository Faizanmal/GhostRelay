import { describe, expect, it } from "vitest";
import openapi from "../openapi.json";
import { createApiClient } from "./index";

describe("generated OpenAPI contract", () => {
  it("documents the health, readiness and info operations", () => {
    expect(Object.keys(openapi.paths)).toEqual(
      expect.arrayContaining(["/health", "/ready", "/v1/info"]),
    );
    expect(openapi.paths["/ready"].get.operationId).toBe("getReadiness");
  });

  it("documents the identity, workspace, device and grant operations (ADR 0020)", () => {
    expect(Object.keys(openapi.paths)).toEqual(
      expect.arrayContaining([
        "/v1/auth/signup",
        "/v1/auth/login",
        "/v1/auth/me",
        "/v1/workspaces",
        "/v1/workspaces/{workspace_id}/members",
        "/v1/workspaces/{workspace_id}/invitations",
        "/v1/workspaces/{workspace_id}/devices/enrollments",
        "/v1/workspaces/{workspace_id}/devices/{device_id}/actions",
        "/v1/device/grants",
        "/v1/device/revocations",
        "/v1/workspaces/{workspace_id}/audit/verify",
      ]),
    );
  });

  it("gives every operation a unique operationId", () => {
    const ids = Object.values(openapi.paths).flatMap((item) =>
      Object.values(item as Record<string, { operationId?: string }>).map((op) => op.operationId),
    );
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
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
