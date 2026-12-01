/**
 * Model providers (ADR 0027). Thin HTTP clients rather than SDKs, so egress, limits and token accounting are
 * explicit (ADR 0012).
 *
 *  - `openai` API: OpenAI-compatible `POST {baseUrl}/chat/completions`. Covers Ollama (`http://127.0.0.1:11434/v1`),
 *    vLLM (`http://host:8000/v1`) and hosted OpenAI-compatible services.
 *  - `anthropic` API: `POST {baseUrl}/v1/messages` (request format checked against the official docs 2026-11-18).
 *
 * Locality: `local` must be a loopback URL, `edge` a loopback or private-network URL, `cloud` must use HTTPS.
 * Whether a locality may be used at all is decided by the signed workspace policy, not here.
 */
import { z } from "zod";
import type { Policy, ProviderAttempt } from "./schema";

export const PROVIDER_KINDS = ["local", "edge", "cloud"] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

export const ProviderConfigSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/),
    label: z.string().min(1).max(80),
    kind: z.enum(PROVIDER_KINDS),
    api: z.enum(["openai", "anthropic"]),
    baseUrl: z.url().max(300),
    model: z.string().min(1).max(120),
    /** Secret. Kept in device settings only; never written to the ledger, logs or checkpoints. */
    apiKey: z.string().max(400).optional(),
    timeoutMs: z.number().int().min(1000).max(300_000),
    maxOutputTokens: z.number().int().min(64).max(16_000),
    jsonMode: z.boolean(),
    anthropicVersion: z.string().max(40).optional(),
  })
  .strict();
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

/** Public description (safe to record): no key, no URL credentials. */
export interface ProviderInfo {
  id: string;
  kind: ProviderKind;
  api: "openai" | "anthropic";
  model: string;
  host: string;
}

export const ANTHROPIC_VERSION = "2026-10-21";
export const MAX_RESPONSE_BYTES = 256 * 1024;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class ProviderError extends Error {
  override readonly name = "ProviderError";
  constructor(
    readonly outcome: ProviderAttempt["outcome"],
    message: string,
  ) {
    super(message);
  }
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
function isPrivate(host: string): boolean {
  if (LOOPBACK.has(host)) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal");
}

/** Null if the URL is acceptable for the declared locality, otherwise the reason. */
export function checkProviderUrl(kind: ProviderKind, baseUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return "base URL is not a URL";
  }
  if (u.username || u.password)
    return "credentials in the URL are not allowed; use the API key field";
  if (u.protocol !== "http:" && u.protocol !== "https:") return "only http and https are allowed";
  if (kind === "local" && !LOOPBACK.has(u.hostname))
    return "a local provider must use a loopback address";
  if (kind === "edge" && !isPrivate(u.hostname))
    return "an edge provider must be on this machine or the private network";
  if (kind === "cloud" && u.protocol !== "https:") return "a cloud provider must use HTTPS";
  return null;
}

/** Null if the workspace policy allows this provider, otherwise the reason. */
export function policyBlocks(p: ProviderInfo, policy: Policy): string | null {
  if (p.kind === "cloud" && !policy.allowCloud)
    return "workspace policy does not allow sending data to cloud providers";
  if (p.kind === "edge" && !policy.allowEdge)
    return "workspace policy does not allow edge providers";
  return null;
}

export interface ChatRequest {
  system: string;
  user: string;
  maxTokens: number;
  signal?: AbortSignal | undefined;
}

export interface ChatResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  estimated: boolean;
  model: string;
}

export interface ChatProvider {
  readonly info: ProviderInfo;
  complete(req: ChatRequest): Promise<ChatResponse>;
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, max + 1);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) {
      await reader.cancel();
      throw new ProviderError("malformed", `response exceeds ${String(max)} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return new TextDecoder().decode(out);
}

const int = (v: unknown): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;

function infoOf(c: ProviderConfig): ProviderInfo {
  return { id: c.id, kind: c.kind, api: c.api, model: c.model, host: new URL(c.baseUrl).host };
}

export function createProvider(config: ProviderConfig, fetchImpl: FetchLike): ChatProvider {
  const c = ProviderConfigSchema.parse(config);
  const urlProblem = checkProviderUrl(c.kind, c.baseUrl);
  if (urlProblem) throw new Error(`provider ${c.id}: ${urlProblem}`);
  const base = c.baseUrl.replace(/\/+$/, "");
  const info = infoOf(c);

  async function post(
    url: string,
    headers: Record<string, string>,
    body: unknown,
    signal?: AbortSignal,
  ) {
    const timeout = AbortSignal.timeout(c.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: combined,
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
    } catch (e) {
      if (signal?.aborted)
        throw signal.reason instanceof Error
          ? signal.reason
          : new DOMException("aborted", "AbortError");
      if (timeout.aborted)
        throw new ProviderError("timeout", `no response within ${String(c.timeoutMs)} ms`);
      throw new ProviderError(
        "unavailable",
        `request failed: ${(e as Error).message.slice(0, 160)}`,
      );
    }
    let text: string;
    try {
      text = await readCapped(res, MAX_RESPONSE_BYTES);
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if (timeout.aborted)
        throw new ProviderError(
          "timeout",
          `response not complete within ${String(c.timeoutMs)} ms`,
        );
      throw new ProviderError("unavailable", "connection lost while reading the response");
    }
    if (res.status === 429 || res.status >= 500)
      throw new ProviderError("unavailable", `HTTP ${String(res.status)}`);
    if (res.status >= 400)
      throw new ProviderError("http-error", `HTTP ${String(res.status)}: ${text.slice(0, 160)}`);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ProviderError("malformed", "provider returned a body that is not JSON");
    }
  }

  if (c.api === "openai") {
    return {
      info,
      async complete(req) {
        const body = await post(
          `${base}/chat/completions`,
          c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {},
          {
            model: c.model,
            messages: [
              { role: "system", content: req.system },
              { role: "user", content: req.user },
            ],
            temperature: 0,
            max_tokens: Math.min(req.maxTokens, c.maxOutputTokens),
            stream: false,
            ...(c.jsonMode ? { response_format: { type: "json_object" } } : {}),
          },
          req.signal,
        );
        const r = body as {
          choices?: { message?: { content?: unknown } }[];
          usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
          model?: unknown;
        };
        const text = r.choices?.[0]?.message?.content;
        if (typeof text !== "string")
          throw new ProviderError("malformed", "response has no message content");
        const tin = int(r.usage?.prompt_tokens);
        const tout = int(r.usage?.completion_tokens);
        return {
          text,
          tokensIn: tin ?? estimateTokens(req.system + req.user),
          tokensOut: tout ?? estimateTokens(text),
          estimated: tin === null || tout === null,
          model: typeof r.model === "string" ? r.model.slice(0, 120) : c.model,
        };
      },
    };
  }
  return {
    info,
    async complete(req) {
      const body = await post(
        `${base}/v1/messages`,
        {
          "anthropic-version": c.anthropicVersion ?? ANTHROPIC_VERSION,
          ...(c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}),
        },
        {
          model: c.model,
          max_tokens: Math.min(req.maxTokens, c.maxOutputTokens),
          temperature: 0,
          system: req.system,
          messages: [{ role: "user", content: req.user }],
        },
        req.signal,
      );
      const r = body as {
        content?: { type?: unknown; text?: unknown }[];
        usage?: { input_tokens?: unknown; output_tokens?: unknown };
        model?: unknown;
      };
      const text = (r.content ?? [])
        .filter((b) => b.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("");
      if (!text) throw new ProviderError("malformed", "response has no text content");
      const tin = int(r.usage?.input_tokens);
      const tout = int(r.usage?.output_tokens);
      return {
        text,
        tokensIn: tin ?? estimateTokens(req.system + req.user),
        tokensOut: tout ?? estimateTokens(text),
        estimated: tin === null || tout === null,
        model: typeof r.model === "string" ? r.model.slice(0, 120) : c.model,
      };
    },
  };
}
