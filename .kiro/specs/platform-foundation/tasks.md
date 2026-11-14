# Implementation Plan: Platform Foundation

Legend: **[M]** must / **[S]** should / **[C]** could. `‖` = parallelizable with siblings. Dependencies listed as `needs`.

- [ ] F-01 [M] Create workspace with `pnpm init` and pnpm workspaces; record versions in scaffold log. _Requirements: R1_
- [ ] F-02 [M] Add `tsconfig.base.json` (strict flags), per-package tsconfig references, build scripts. needs F-01. _Requirements: R1_
- [ ] F-03 [M] Configure ESLint (typescript-eslint, security rules) and Prettier. needs F-02. _Requirements: R2_
- [ ] F-04 [M] Configure Vitest workspace + fast-check helper (`numRuns` env override, seed printing). needs F-02. _Requirements: R2_
- [ ] F-05 [M] Create `packages/core-types` with ports and error taxonomy (Zod schemas first). needs F-02. Spike S-01 (better-sqlite3 prebuilds on Windows/Linux) runs here. _Requirements: R1_
- [ ] F-06 [M] ‖ GitHub Actions CI (matrix, artifacts). needs F-03,F-04. _Requirements: R2_
- [ ] F-07 [M] ‖ dependency-cruiser rules from `docs/architecture/00` §6. needs F-05. _Requirements: R2_
- [ ] F-08 [M] ‖ Secret scan + `pnpm audit` in CI and pre-commit. Select tools after checking docs. _Requirements: R2_
- [ ] F-09 [M] ‖ Hooks: typecheck-on-save, secret-scan-on-save, evidence-reminder-post-task, mermaid-lint-on-doc-save. _Requirements: R4_
- [ ] F-10 [S] ‖ Custom agents: security-reviewer, distsys-reviewer, test-auditor. _Requirements: R4_
- [ ] F-11 [M] ‖ `scripts/record-report` with unit tests (refuses fabricated reports). needs F-04. _Requirements: R3_
- [ ] F-12 [M] ‖ Mermaid lint/render check and OpenAPI lint in CI; fix any diagram errors found in Phase 0 docs. needs F-06. _Requirements: R5_
- [ ] F-13 [M] ‖ `trace-properties` and `check-capability-matrix` scripts. needs F-04. _Requirements: R3_
- [ ] F-14 [S] ‖ `submission-check` script and re-read official Rules tab, record findings in `docs/evidence/rules-check.md`. _Requirements: R5_
- [ ] F-15 [C] ‖ MCP configuration (docs lookup) without credentials; document usage. _Requirements: R4_
- [ ] F-16 [M] Gate 1 criteria G1-1, G1-2 evidence recorded. needs F-06..F-13. _Requirements: R2, R3_
