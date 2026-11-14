# Kiro Workflow and Hackathon Compliance

## Kiro usage (judged under Technological Implementation)
- **Specs**: every major feature has `.kiro/specs/<feature>/requirements.md`, `design.md`, `tasks.md`. Use EARS-style acceptance criteria. Implement from tasks.
- **Steering**: keep this directory current. Add feature-specific steering with `inclusion: fileMatch` or `auto` when useful.
- **Hooks**: create via the `createHook` tool into `.kiro/hooks/`. Candidates: lint/typecheck on save, secret scan before commit, test run after task completion, capability-matrix reminder after task completion.
- **Custom agents**: create specialized agents (e.g. security reviewer, distributed-systems reviewer, test auditor) when a recurring review pattern appears.
- **MCP / powers**: add only those that serve real needs (docs lookup, database inspection, browser testing). Never commit credentials in MCP config.
- **Evidence**: append dated notes to `docs/evidence/kiro-usage.md` whenever a Kiro feature materially shaped the work. Include what was tried, what happened and what changed. These feed the submission write-up (IDE vs CLI vs Web vs Crew, custom agents, hooks, specs vs vibe coding, steering strategy, MCP, PBT, powers).

## Repository compliance (Kiroween 2026)
- Public GitHub repo. OSI license file at root, detectable by GitHub (MIT).
- `.kiro/` committed at root. **Never ignore `.kiro/` or any subfolder in `.gitignore`.**
- All source, assets and setup instructions in the repo.
- Project is new: first commit is on or after 2026-10-30.
- Demo video under 3 minutes, public YouTube, shows the working project end to end.
- Optional bonuses to plan for: blog post (#KiroweenHackathon26 social post, public blog about Kiro and the project), Best Demo.

## Phase gating
Phases end with a gate document in `docs/phase-gates/phase-N.md` listing acceptance criteria, evidence links (real test output) and unresolved failures. The next phase starts only after the gate is verified or failures are documented.
