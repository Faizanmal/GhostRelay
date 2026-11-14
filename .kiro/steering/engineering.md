# Engineering Standards

## Architecture
- Modular monorepo; one package per module with an explicit public interface. No deep imports across modules.
- Domain-driven boundaries. Domain logic is free of I/O; adapters (storage, transport, inference) are injected (dependency inversion).
- Event-sourced core: state changes are append-only, signed events; read models are derived.
- Prefer composition, small interfaces, single responsibility.

## Technology selection
- The stack is **not yet chosen**. Choose via ADRs (`docs/adr/`) comparing alternatives on correctness, simplicity, reversibility, ecosystem maturity and offline/edge fit.
- Validate every version and API against current official docs before pinning. Record source URL and date.
- Use established libraries for crypto (e.g. libsodium or platform WebCrypto/ring-class libraries), CRDTs/consensus (e.g. Automerge/Yjs, Raft implementations), storage and search. Do not implement your own.
- Scaffold with official CLIs.

## Code quality
- Strict typing (TypeScript `strict`, or equivalent in the chosen language). No `any` without a justified comment.
- Validate all input at trust boundaries with schema validation (e.g. Zod/JSON Schema) and generate API docs from the schemas (OpenAPI).
- Errors are typed and explicit. No swallowed exceptions.
- Conventional Commits. Small commits. Lint and format enforced.

## Documentation artifacts
- Specs: `.kiro/specs/<feature>/{requirements,design,tasks}.md`
- ADRs: `docs/adr/NNNN-title.md`
- API docs: `docs/api/`
- Test reports: `docs/test-reports/` (raw tool output only)
- Evidence: `docs/evidence/`
- Blockers and compute recommendations: `docs/blockers.md`
- Phase gates: `docs/phase-gates/`
- Capability matrix: `docs/capability-matrix.md`
