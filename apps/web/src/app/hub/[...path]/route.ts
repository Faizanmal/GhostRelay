import { getEnv } from "@/lib/env";

/**
 * Same-origin proxy to the hub API so the session cookie stays first-party (SameSite=Lax, HttpOnly).
 * Only /v1/* is forwarded, to the single configured upstream (no SSRF). Redirects are passed through
 * unchanged so OIDC navigation works.
 */
// x-forwarded-for is dropped: this proxy cannot vouch for a browser-supplied value, so audit IPs record the proxy.
const REQUEST_HOP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "host",
  "content-length",
  "upgrade",
  "x-forwarded-for",
]);
const RESPONSE_DROP = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

async function proxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  if (path[0] !== "v1" || path.some((s) => s === "" || s === "." || s === "..")) {
    return Response.json({ title: "Not Found", status: 404 }, { status: 404 });
  }
  const env = getEnv();
  const search = new URL(request.url).search;
  const target = `${env.GR_API_BASE_URL}/${path.map(encodeURIComponent).join("/")}${search}`;
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!REQUEST_HOP.has(key.toLowerCase())) headers.set(key, value);
  });
  const method = request.method.toUpperCase();
  const body = method === "GET" || method === "HEAD" ? null : await request.arrayBuffer();
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(env.GR_API_TIMEOUT_MS * 5),
    });
  } catch {
    return Response.json(
      {
        title: "Service Unavailable",
        status: 503,
        detail: "hub API unreachable",
        code: "DependencyUnavailable",
      },
      { status: 503 },
    );
  }
  const out = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!RESPONSE_DROP.has(key.toLowerCase()) && key.toLowerCase() !== "set-cookie")
      out.set(key, value);
  });
  for (const cookie of upstream.headers.getSetCookie()) out.append("set-cookie", cookie);
  out.set("cache-control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { proxy as DELETE, proxy as GET, proxy as PATCH, proxy as POST };
