# ADR 0031 — Nonce Content Security Policy and per-client auth rate limits

Status: Accepted (2026-12-03). Refines ADR 0014 (API and UI stack) and ADR 0020 (identity). Closes two findings of the 2026-12-03 acceptance audit (no CSP; no per-client auth rate limit); see `docs/blockers.md`.

## Context

The threat model lists CSP as the mitigation for XSS leading to key use (T-E8), but the web app sent no CSP. The hub API locked individual accounts after repeated failures, but nothing limited one client trying many accounts (credential stuffing). Measured on 2026-12-03: 40 anonymous login attempts against different accounts all returned 401.

## Decision

1. **Nonce CSP per request** in `apps/web/src/proxy.ts`, following the Next.js 16 guide shipped in `node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md` (read 2026-12-03). `script-src 'self' 'nonce-…' 'strict-dynamic' 'wasm-unsafe-eval'` (plus `'unsafe-eval'` in development only), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. Pages are rendered per request (`await connection()` in the root layout) so that Next.js can attach the nonce.
   - `style-src` keeps `'unsafe-inline'`, because React `style` attributes cannot carry nonces.
   - `connect-src` allows any `http(s)`/`ws(s)` origin, because edge nodes, relays and local model servers are addresses that users choose.
   - Zod 4 runs in jitless mode in the browser (`src/lib/zod-csp.ts`), so its `Function("")` capability probe does not cause CSP violations.
2. **Per-client-IP sliding windows** on the anonymous auth endpoints (`ghostrelay_api/identity/ratelimit.py`). Failed logins are counted per IP (default 50 per 300 s), and so are signups (default 30 per 300 s); the response is 429 with `Retry-After`. The limit is checked before the password is verified, so a blocked client learns nothing. Successful logins do not use up the budget.
3. API responses carry `X-Content-Type-Options: nosniff`.

## Alternatives considered

- **Hash-based CSP on static pages.** Keeps static rendering, but Next.js does not emit hashes for its inline bootstrap scripts, so it was not workable.
- **Redis-backed limiter.** Correct for several API processes. The current hub runs one process and Redis is optional in the default profile, so the in-memory limiter ships now and Redis is recorded in `docs/blockers.md`.

## Consequences

- Every page is rendered per request. There is no static prerendering, which costs some server CPU per page view.
- Behind the web proxy all browsers share one client IP (the proxy drops `X-Forwarded-For` on purpose), so the per-IP limit acts as a shared limit for browser traffic. The defaults allow normal team use. An attacker can still use up the shared failed-login budget for up to 5 minutes, which is a denial of service on login. Forwarding a verified client address from the proxy fixes this and is recorded in `docs/blockers.md`.
- Evidence: `docs/test-reports/2026-12-03-csp-nonce-check.txt`, `2026-12-03-lab-e2e.txt` (no violations during a full lab run), `2026-12-03-ratelimit-tests.txt`.
