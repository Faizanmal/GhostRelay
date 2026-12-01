import { describe, expect, it } from "vitest";
import {
  ProviderError,
  checkProviderUrl,
  createProvider,
  policyBlocks,
  type ProviderConfig,
} from "./providers";
import { DEFAULT_POLICY } from "./schema";

const base: ProviderConfig = {
  id: "ollama",
  label: "Ollama",
  kind: "local",
  api: "openai",
  baseUrl: "http://127.0.0.1:11434/v1",
  model: "llama3.2",
  timeoutMs: 2000,
  maxOutputTokens: 800,
  jsonMode: true,
};

function fake(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const seen: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const f = async (url: string, init: RequestInit) => {
    seen.push({
      url,
      init,
      body: JSON.parse(typeof init.body === "string" ? init.body : "{}") as Record<string, unknown>,
    });
    return handler(url, init);
  };
  return { f, seen };
}

const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });

describe("OpenAI-compatible provider (Ollama, vLLM, hosted)", () => {
  it("sends a JSON-mode chat completion and reads content and usage", async () => {
    const { f, seen } = fake(() =>
      json({
        model: "llama3.2:latest",
        choices: [{ message: { content: '{"claims":[]}' } }],
        usage: { prompt_tokens: 120, completion_tokens: 9 },
      }),
    );
    const p = createProvider(base, f);
    const r = await p.complete({ system: "sys", user: "hello", maxTokens: 5000 });
    expect(r).toEqual({
      text: '{"claims":[]}',
      tokensIn: 120,
      tokensOut: 9,
      estimated: false,
      model: "llama3.2:latest",
    });
    expect(seen[0]?.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(seen[0]?.body).toMatchObject({
      model: "llama3.2",
      temperature: 0,
      max_tokens: 800,
      stream: false,
      response_format: { type: "json_object" },
    });
    expect(seen[0]?.init.credentials).toBe("omit");
    expect((seen[0]?.init.headers as Record<string, string>)["authorization"]).toBeUndefined();
  });

  it("sends the API key only as a bearer header and estimates missing usage", async () => {
    const { f, seen } = fake(() => json({ choices: [{ message: { content: "{}" } }] }));
    const p = createProvider(
      {
        ...base,
        id: "cloud",
        kind: "cloud",
        baseUrl: "https://api.example.com/v1",
        apiKey: "sk-test-123",
      },
      f,
    );
    const r = await p.complete({ system: "s", user: "u".repeat(400), maxTokens: 100 });
    expect(r.estimated).toBe(true);
    expect(r.tokensIn).toBe(101);
    expect((seen[0]?.init.headers as Record<string, string>)["authorization"]).toBe(
      "Bearer sk-test-123",
    );
    expect(JSON.stringify(p.info)).not.toContain("sk-test");
  });

  it("classifies failures", async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => Promise.reject(new TypeError("fetch failed")), "unavailable"],
      [() => json({ error: "overloaded" }, 503), "unavailable"],
      [() => json({ error: "rate" }, 429), "unavailable"],
      [() => json({ error: "bad key" }, 401), "http-error"],
      [() => new Response("<html>gateway</html>", { status: 200 }), "malformed"],
      [() => json({ choices: [] }), "malformed"],
      [() => new Response("x".repeat(300 * 1024)), "malformed"],
    ];
    for (const [h, outcome] of cases) {
      const p = createProvider(base, fake(h).f);
      await expect(p.complete({ system: "s", user: "u", maxTokens: 10 })).rejects.toMatchObject({
        outcome,
      });
    }
  });

  it("times out", async () => {
    const p = createProvider(
      { ...base, timeoutMs: 1000 },
      (_u, init) =>
        new Promise((_r, reject) =>
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("t", "AbortError"));
          }),
        ),
    );
    await expect(p.complete({ system: "s", user: "u", maxTokens: 10 })).rejects.toMatchObject({
      outcome: "timeout",
    });
  });

  it("propagates the run's abort signal as an abort, not a provider failure", async () => {
    const ctl = new AbortController();
    const p = createProvider(
      base,
      (_u, init) =>
        new Promise((_r, reject) =>
          init.signal?.addEventListener("abort", () => {
            reject(new DOMException("a", "AbortError"));
          }),
        ),
    );
    const call = p.complete({ system: "s", user: "u", maxTokens: 10, signal: ctl.signal });
    ctl.abort(new DOMException("interrupted", "AbortError"));
    await expect(call).rejects.toSatisfy(
      (e: unknown) => !(e instanceof ProviderError) && (e as Error).name === "AbortError",
    );
  });
});

describe("Anthropic provider", () => {
  it("uses the Messages API with the documented version header", async () => {
    const { f, seen } = fake(() =>
      json({
        model: "claude-x",
        content: [{ type: "text", text: '{"plan":[]}' }],
        usage: { input_tokens: 50, output_tokens: 4 },
      }),
    );
    const p = createProvider(
      {
        ...base,
        id: "anthropic",
        kind: "cloud",
        api: "anthropic",
        baseUrl: "https://api.anthropic.com",
        model: "claude-x",
        apiKey: "k",
      },
      f,
    );
    const r = await p.complete({ system: "sys", user: "u", maxTokens: 300 });
    expect(r).toMatchObject({ text: '{"plan":[]}', tokensIn: 50, tokensOut: 4, estimated: false });
    expect(seen[0]?.url).toBe("https://api.anthropic.com/v1/messages");
    expect(seen[0]?.init.headers).toMatchObject({
      "anthropic-version": "2026-10-21",
      authorization: "Bearer k",
    });
    expect(seen[0]?.body).toMatchObject({
      model: "claude-x",
      system: "sys",
      max_tokens: 300,
      messages: [{ role: "user", content: "u" }],
    });
  });
});

describe("provider locality and policy", () => {
  it("enforces URLs per locality", () => {
    expect(checkProviderUrl("local", "http://127.0.0.1:11434/v1")).toBeNull();
    expect(checkProviderUrl("local", "http://192.168.1.5:11434/v1")).toMatch(/loopback/);
    expect(checkProviderUrl("edge", "http://192.168.1.5:8000/v1")).toBeNull();
    expect(checkProviderUrl("edge", "http://gpu.example.com/v1")).toMatch(/private network/);
    expect(checkProviderUrl("cloud", "http://api.example.com/v1")).toMatch(/HTTPS/);
    expect(checkProviderUrl("cloud", "https://user:pw@api.example.com/v1")).toMatch(/credentials/);
    expect(checkProviderUrl("cloud", "file:///etc/passwd")).toMatch(/http/);
    expect(() => createProvider({ ...base, baseUrl: "http://10.0.0.2:11434/v1" }, fetch)).toThrow(
      /loopback/,
    );
  });

  it("cloud and edge use follow the signed policy", () => {
    const info = (kind: "local" | "edge" | "cloud") => ({
      id: "x",
      kind,
      api: "openai" as const,
      model: "m",
      host: "h",
    });
    expect(policyBlocks(info("local"), DEFAULT_POLICY)).toBeNull();
    expect(policyBlocks(info("edge"), DEFAULT_POLICY)).toBeNull();
    expect(policyBlocks(info("cloud"), DEFAULT_POLICY)).toMatch(/does not allow/);
    expect(policyBlocks(info("cloud"), { ...DEFAULT_POLICY, allowCloud: true })).toBeNull();
    expect(policyBlocks(info("edge"), { ...DEFAULT_POLICY, allowEdge: false })).toMatch(/edge/);
  });
});
