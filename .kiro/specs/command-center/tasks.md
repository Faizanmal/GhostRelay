# Implementation Plan: Command Center

- [ ] CC-01 [M] Scaffold with `pnpm create vite` (React + TS), strict config, CSP-ready build. needs F-02. _Requirements: R5_
- [ ] CC-02 [M] `packages/ui` design system tokens, Badge, StatusBar, layout shell. Fixtures typed from OpenAPI are explicitly labeled mock. needs CC-01. _Requirements: R1, R5_
- [ ] CC-03 [M] API client generated/typed from OpenAPI, query layer, WS/SSE integration, stale handling. needs K-11. _Requirements: R1, R7_
- [ ] CC-04 [M] Overview, Fleet and Sync screens (peer lag, modes, counts). needs CC-03, RN-15. _Requirements: R1, R2_
- [ ] CC-05 [M] Approvals screen with attestation flow and taint display. needs CC-03, FE-06. _Requirements: R3_
- [ ] CC-06 [M] Audit and Evidence screen (verification glyphs, SUSPECT/quarantine review, pack export). needs CC-03, TV-13. _Requirements: R4_
- [ ] CC-07 [M] Incidents and Workflows screens. needs FO-04, FE-14. _Requirements: R2_
- [ ] CC-08 [M] TwinForge canvas integration. needs TF-10. _Requirements: R2_
- [ ] CC-09 [S] Agents and Knowledge screens. needs GM-14, KH-04. _Requirements: R2_
- [ ] CC-10 [S] TimeMachine and Blackout Labs screens. needs TM-08, BL-09. _Requirements: R2_
- [ ] CC-11 [M] CSP, token handling, XSS corpus tests. needs CC-03. _Requirements: R6_
- [ ] CC-12 [M] Accessibility automation and keyboard journeys. needs CC-04..CC-08. _Requirements: R2_
- [ ] CC-13 [S] Identity and Settings (enrollment UI, device list, lease state). needs TV-08. _Requirements: R2_
