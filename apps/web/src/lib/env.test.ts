import { describe, expect, it } from "vitest";
import { ConfigError, parseEnv } from "./env";

describe("parseEnv", () => {
  it("applies safe local defaults", () => {
    const env = parseEnv({});
    expect(env.GR_ENV).toBe("local");
    expect(env.GR_API_BASE_URL).toBe("http://127.0.0.1:8000");
    expect(env.GR_LOG_LEVEL).toBe("info");
  });

  it("rejects an unknown profile without echoing values", () => {
    expect(() => parseEnv({ GR_ENV: "prod-ish" })).toThrow(ConfigError);
    try {
      parseEnv({ GR_ENV: "prod-ish" });
    } catch (error) {
      expect(String(error)).not.toContain("prod-ish");
    }
  });

  it("rejects a malformed API URL", () => {
    expect(() => parseEnv({ GR_API_BASE_URL: "not a url" })).toThrow(/GR_API_BASE_URL/);
  });

  it("rejects out-of-range timeouts", () => {
    expect(() => parseEnv({ GR_API_TIMEOUT_MS: "5" })).toThrow(/GR_API_TIMEOUT_MS/);
  });

  it("hardens production: no debug logs, https only", () => {
    expect(() => parseEnv({ GR_ENV: "production", GR_LOG_LEVEL: "debug" })).toThrow(/debug/);
    expect(() =>
      parseEnv({ GR_ENV: "production", GR_API_BASE_URL: "http://api.internal:8000" }),
    ).toThrow(/https/);
    expect(parseEnv({ GR_ENV: "production", GR_API_BASE_URL: "https://api.internal" }).GR_ENV).toBe(
      "production",
    );
  });

  it("allows http to a container-network service name in production, but never to a real address", () => {
    expect(parseEnv({ GR_ENV: "production", GR_API_BASE_URL: "http://api:8000" }).GR_ENV).toBe(
      "production",
    );
    for (const bad of [
      "http://localhost:8000",
      "http://127.0.0.1:8000",
      "http://10.0.0.5:8000",
      "http://api.example.com:8000",
      "http://[::1]:8000",
    ]) {
      expect(() => parseEnv({ GR_ENV: "production", GR_API_BASE_URL: bad })).toThrow(/https/);
    }
  });
});
