import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "./env";
import { checkReadiness } from "./readiness";

beforeEach(() => {
  resetEnvCache();
});

afterEach(() => {
  resetEnvCache();
});

describe("checkReadiness", () => {
  it("reports the hub API as up when it is ready", async () => {
    const fetchStub = (() =>
      Promise.resolve(
        Response.json({ status: "ready", dependencies: [] }, { status: 200 }),
      )) as unknown as typeof fetch;
    const readiness = await checkReadiness(fetchStub);
    expect(readiness.upstream).toBe("ready");
    expect(readiness.status).toBe("ready");
    expect(readiness.dependencies[0]?.state).toBe("up");
  });

  it("stays ready (degraded) when the hub API is unreachable: local-first", async () => {
    const fetchStub = (() =>
      Promise.reject(new TypeError("fetch failed"))) as unknown as typeof fetch;
    const readiness = await checkReadiness(fetchStub);
    expect(readiness.upstream).toBe("unreachable");
    expect(readiness.status).toBe("ready");
    expect(readiness.dependencies[0]?.state).toBe("degraded");
  });

  it("marks the hub API degraded when it reports not ready", async () => {
    const fetchStub = (() =>
      Promise.resolve(Response.json({}, { status: 503 }))) as unknown as typeof fetch;
    const readiness = await checkReadiness(fetchStub);
    expect(readiness.upstream).toBe("not_ready");
    expect(readiness.dependencies[0]?.state).toBe("degraded");
  });
});
