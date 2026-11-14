# Requirements: Platform Foundation

## Introduction
Monorepo, toolchain, CI, quality gates, Kiro automation (hooks, agents, MCP), evidence tooling. Prerequisite for every other spec. Architecture: ADR 0001, 0016; `docs/architecture/01`, `11`.

## Requirements

### R1 Workspace and scaffolding
**User story:** As a developer, I want a reproducible strict TypeScript monorepo created with official CLIs so that all packages share tooling.
1. WHEN the repository is cloned and `pnpm install` is run on Node 26 or 24, THE workspace SHALL install without errors using the committed lockfile.
2. THE workspace SHALL define packages and apps per `docs/architecture/01-components.md` §1 with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and ESM only.
3. WHEN `pnpm -r build` and `pnpm -r typecheck` run, THE workspace SHALL exit 0.
4. THE scaffold commands used SHALL be recorded in `docs/evidence/scaffold-log.md` (official CLIs, versions).

### R2 Quality gates
1. WHEN code is pushed, THE CI SHALL run lint, format check, typecheck, unit, property, integration tests, dependency-rule check, secret scan and dependency audit.
2. IF a dependency-cruiser rule is violated (cross-module deep import, packages importing apps), THEN THE CI SHALL fail.
3. THE CI SHALL upload raw test, coverage and benchmark outputs as artifacts.

### R3 Evidence tooling
1. WHEN `scripts/record-report` is invoked with a command, THE script SHALL execute it, and write `docs/test-reports/<date>-<suite>.txt` containing command, exit code, git SHA, Node version, OS, CPU model and raw output.
2. IF the command did not run or exited by signal, THEN THE script SHALL refuse to write a "pass" report.
3. THE traceability script SHALL list every property `P-*` and whether a test file references it, and SHALL exit non-zero at gates if any is uncovered.
4. THE capability checker SHALL fail if a `REAL` row in the capability matrix has no evidence link.

### R4 Kiro automation
1. THE repository SHALL contain hooks in `.kiro/hooks/` for: typecheck on TS save, secret scan on file create/save of config files, evidence reminder after task completion, and Mermaid lint on docs save.
2. THE repository SHALL contain custom agents for security review, distributed-systems review and test auditing, with documented purpose.
3. IF MCP servers are configured, THEN THE configuration SHALL contain no credentials and SHALL be documented in `docs/evidence/kiro-usage.md`.
4. `.kiro/` SHALL never be ignored by `.gitignore` (CI check using `git check-ignore`).

### R5 Documentation quality
1. THE CI SHALL render or lint every Mermaid block in `docs/**` and fail on syntax errors.
2. THE CI SHALL validate `docs/api/openapi.yaml` with an OpenAPI linter.
3. THE repository SHALL contain a submission checklist script that verifies license, `.kiro/` presence, README run instructions and capability matrix consistency.
