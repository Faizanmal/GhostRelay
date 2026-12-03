# Superseded status reports (archived 2026-12-03)

These files were status and readiness reports written between 2026-11-19 and 2026-12-02. They are kept for history only and **must not be cited**. The independent acceptance audit (`FINAL_KIROWEEN_ACCEPTANCE_REPORT.md` at the repo root) found claims in them that it could not reproduce or found to be false, for example:

- "523/523 unit tests passing" (an arithmetic error: the 2026-12-01 raw run shows 405 TypeScript + 213 Python = 618 passing, while format, lint, typecheck and e2e failed in that run),
- "13 integrated modules, fully functional" (Ghost SDK and Edge Runtime have no code),
- "Security audit PASSED, no high CVEs" (`pnpm audit` showed a critical advisory),
- "Setup tested on a clean machine" (no evidence),
- "READY TO SUBMIT / GO" verdicts.

Current, evidence-backed status lives in `docs/capability-matrix.md`, `docs/blockers.md`, `docs/test-reports/` and `FINAL_KIROWEEN_ACCEPTANCE_REPORT.md`.

`docs/` holds the older copies that sat under `docs/` (they differed from the root copies). The current demo script and Devpost template are `DEMO_VIDEO_SCRIPT.md` and `DEVPOST_SUBMISSION_TEMPLATE.md` at the repo root.
