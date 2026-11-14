# Design: Command Center

## App
`apps/command-center`: React 19.3 + Vite 8.3 + TypeScript strict. Server state via TanStack Query (version validated at scaffold). Routing via a router library chosen at scaffold. Styling via CSS variables with a tokenized design system in `packages/ui` (shared with FieldOps PWA).

## Screen map
```mermaid
flowchart LR
  OV["Overview"] --> FL["Fleet and Sync"]
  OV --> IN["Incidents"]
  OV --> TW["TwinForge canvas"]
  OV --> WF["Workflows"]
  OV --> AP["Approvals"]
  OV --> AG["Agents"]
  OV --> KB["Knowledge"]
  OV --> AU["Audit and Evidence"]
  OV --> TM["TimeMachine"]
  OV --> BL["Blackout Labs"]
  OV --> ST["Identity and Settings"]
```

## Status bar contract
Fed by `/status` and WS events: lifecycle, connectivity, peers (count, worst lag), unsynced, pending, suspect, degraded dependencies with capability labels. Always visible. Clicking opens details.

## Approval attestation flow
```mermaid
sequenceDiagram
  participant U as User (browser)
  participant S as Signer (user's device key: PWA / CLI / desktop)
  participant H as Hub (ghostd)
  U->>H: GET /approvals/{id} (params, taint sources)
  U->>S: request signature over (type, payloadHash, subject, nonce, expiresAt)
  S->>U: show params for confirmation, return attest
  U->>H: POST /approvals/{id}/decision + X-GR-Command-Signature
  H->>H: verify attest, authorize, append approval.granted
```
When the browser itself is the signer (light-node key present), steps collapse locally.

## Design system
Tokens: color (dark base, high-contrast text, state colors with non-color cues), spacing, type scale, motion (respect `prefers-reduced-motion`). Components: StatusBar, Badge (REAL/SIMULATED/EXPERIMENTAL), Timeline, GraphCanvas wrapper, ApprovalCard, EventRow with verification glyphs, ConflictPanel. Halloween identity: ghost glyph, subtle fog gradients on the overview, no flashing content.

## Security
CSP: `default-src 'self'`, no inline scripts, `connect-src` limited to the node. Strict output encoding. Token in memory. T2+ requires attest.

## Testing
Component tests (Vitest + testing library, version validated), Playwright journeys (G3-1/3), axe automation, XSS corpus, offline/stale behavior tests, visual regression only if baseline tooling is justified.

## Dependencies
Consumes APIs from K-11, FO, TF, FE, GM, TM, BL. CC-01/02 can start immediately with typed fixtures from the OpenAPI contract (labeled mock data, not product claims).
