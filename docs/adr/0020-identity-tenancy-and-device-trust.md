# ADR 0020 — Identity, tenancy and device trust on the hub tier

Status: Accepted (2026-11-14). Builds on ADR 0007 (identity model), ADR 0019 (hub tier). Amends ADR 0007 on session transport and ADR 0019 on what the hub may hold.

## Context
Users need accounts, workspaces, invitations, roles, devices and sessions before any product module can work. The node ledger (TrustVault) is not implemented yet. ADR 0019 said hub tables are derived only. Account credentials, sessions and invitations cannot be derived from the ledger: they are inherently server-side. Authority facts (memberships, roles, devices, revocations) are in scope for the ledger later.

## Decision

1. **Hub account authority (new category in ADR 0019).** PostgreSQL is authoritative for account-plane data: users, password hashes, OIDC links, web sessions, invitations, enrollment challenges, replay nonces. These never enter the ledger.
2. **Workspace authority facts are signed, hash-chained audit events.** Every change to membership, roles, devices, grants and workspace settings appends an `audit_events` row. Each row is hash-linked within its workspace chain and signed with the workspace Ed25519 key, in the same transaction as the change. The relational tables (`memberships`, `role_bindings`, `devices`, ...) are the queryable state. The signed chain is the tamper-evident record. When TrustVault lands, these events are bridged into the ledger as `identity.*` events, and the ledger becomes authoritative (tracked as C-19).
3. **Tenant isolation is enforced in four places:**
   - **API**: every workspace route resolves the caller's active membership and permissions before any query. Unknown and foreign workspaces both return 404.
   - **Database**: PostgreSQL Row-Level Security, `FORCE`d, on every tenant table. The API runs each request in a transaction as the non-superuser role `ghostrelay_app` (`SET LOCAL ROLE`) with `app.user_id` and `app.workspace_id` set via `set_config(..., true)`. Composite foreign keys `(workspace_id, id)` make cross-tenant references impossible. Lookups that must happen before a tenant is known (session token, login email, device id, invitation token, OIDC subject, audit chain head) go through narrow `SECURITY DEFINER` functions.
   - **Object storage**: keys are `ws/<workspaceId>/<category>/<name>`, built and checked by `TenantObjectStore`. Presigned URLs are only created for the caller's prefix.
   - **Synchronization**: NATS subjects are `gr.ws.<workspaceId>.…`. Device permissions are derived from the offline grant's `iss` and `dev`. The sync scope checker rejects any subject outside the grant's workspace.
4. **Web sessions use cookies.** This amends ADR 0007, which said Authorization header only. The browser gets an opaque random token in an `HttpOnly`, `SameSite=Lax` cookie (`__Host-` prefixed and `Secure` outside local/test). Only `SHA-256(token)` is stored. Idle timeout 12 h, absolute timeout 7 days (configurable). Unsafe methods require an `X-GR-CSRF` header equal to `HMAC(server key, session id)`. Cookies keep the token out of JavaScript (XSS cannot exfiltrate it), and the CSRF header covers the cookie's ambient authority. Non-browser clients and devices use device-signed requests, not cookies.
5. **Passwords**: Argon2id (`argon2-cffi`, library defaults, verified on login and rehashed when parameters change). Minimum length 12, maximum 256. Generic error messages. 5 failures lock the account for 15 minutes. A dummy hash is verified for unknown emails to equalize timing.
6. **OIDC (optional, EXPERIMENTAL until tested against a real IdP)**: Authorization Code + PKCE (S256), `state` (single use, 10 min, hashed at rest) and `nonce`, ID token verified with the provider's JWKS (PyJWT), `iss`/`aud`/`exp`/`nonce` checked, algorithms limited to RS256/ES256/EdDSA. Existing accounts are linked by email only when `email_verified` is true. `next` redirects must be relative paths.
7. **Device identity**: Ed25519 keys generated on the device. In browsers: WebCrypto `generateKey({name: "Ed25519"}, extractable=false)`, with the `CryptoKey` stored in IndexedDB, so the private key bytes are never exposed to JavaScript. Other platforms record their custody in `key_storage` (`os-keystore`, `hardware`, `software`). Enrollment requires proof of possession: the device signs a server challenge bound to workspace, enrollment and public key. Both screens show a short authentication string (SAS) derived from the key and challenge. Devices start `pending`, unless the enrolling member holds `devices:approve`. States: `pending → trusted ⇄ suspended → revoked` (terminal).
8. **Workspace signing keys**: one Ed25519 key per workspace, created with the workspace. The private key is encrypted at rest with AES-256-GCM under a key-encryption key from `GR_KEY_ENCRYPTION_KEY`, with AAD binding workspace and key id. Production must supply the KEK from a secret manager or KMS. Rotation keeps old public keys for verification. This is an online signing key on the hub, a weaker posture than the offline root of ADR 0007. Root-of-trust separation (offline root, M-of-N admins) remains the TrustVault target.
9. **Offline grants and revocation**: specified in `docs/security/offline-authorization.md`.
10. **Python 3.14 for the API service.** Driven by spike S-10: `pytest-pglite` (real PostgreSQL 17.5 compiled to WebAssembly, in-process) requires Python ≥ 3.14 and lets RLS tests run without Docker. It is a development-only dependency. On Windows it needs `tcp=True, unix_socket=False, template_cache=False` (the template cache uses `fcntl`). CI runs the same database tests against real PostgreSQL 18 (`GR_TEST_DATABASE_URL`).

## Alternatives
- Application-level filtering only (no RLS): one missing `WHERE` leaks tenants. Rejected.
- Schema- or database-per-tenant: stronger isolation, but migrations and pooling multiply. Revisit for large tenants.
- JWT access tokens for the web: cannot be revoked without a denylist, and they live in JS-readable storage. Rejected for the browser.
- An auth SaaS: violates local-first and offline operation.

## Consequences
- More SQL (policies, definer functions), covered by direct RLS tests.
- The hub becomes the online authority for account and membership data until TrustVault bridges it.
- Email delivery for invitations is not implemented. The inviter receives a single-use link to share (labeled in UI).
- Password reset and email verification are not implemented (UNIMPLEMENTED in the capability matrix).

## Validation
`services/api/tests/identity/*` (expired credentials, cross-tenant access, unauthorized enrollment, replay, invalid signatures, offline grants, OIDC, audit tamper detection), `packages/trust` tests including a cross-language vector, Playwright onboarding and device journeys.
