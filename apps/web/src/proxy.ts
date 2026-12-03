import { NextResponse, type NextRequest } from "next/server";

/**
 * Per-request nonce Content Security Policy (threat model T-E8), following the Next.js 16 guide
 * (node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md). Next.js reads the nonce from
 * the request's CSP header and adds it to its own scripts; 'strict-dynamic' lets those scripts load chunks.
 * No inline script runs without the nonce, so injected markup cannot execute script.
 *
 * Kept deliberately open:
 * - style-src 'unsafe-inline': React `style` attributes (3D view, charts) cannot carry nonces.
 * - connect-src http(s)/ws(s): edge nodes, cloud relays and local model servers are user-chosen addresses.
 * - 'wasm-unsafe-eval': Automerge runs as WebAssembly in the browser.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = btoa(crypto.randomUUID());
  const isDev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss: http: https: blob: data:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not route handlers (/api, /hub proxy), static assets or prefetches.
      source: "/((?!api|hub|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
