# ADR 0009 — Storage: SQLite behind a port

Status: Accepted (2026-11-14). Binary availability subject to spike S-01.

## Decision
- Full nodes: SQLite in WAL mode via **better-sqlite3 13.1.1** (MIT, Node >=22, prebuilt binaries for linux/win32/darwin on x64 and arm64 per package exports, 2026-11-14), accessed through a synchronous `Storage` port with explicit transactions (`BEGIN IMMEDIATE`).
- `STRICT` tables, parameterized statements only, forward-only checksummed migrations. Schema in `docs/architecture/05-data-model.md`.
- Light nodes: same port over IndexedDB (and optionally SQLite WASM later).
- Blobs on the filesystem in a content-addressed tree with an index table.
- Vector search: `sqlite-vec` 0.1.9 (pre-1.0) is `EXPERIMENTAL`. Fallback FTS5 plus brute-force cosine.
- Built-in `node:sqlite` is not used for now: its API is still evolving in Node 26.x releases (a rename from `DatabaseSync` to `Database` was reported for 26.11, per a secondary source, unverified against official docs).

## Alternatives
LevelDB/LMDB (less query power for projections), Postgres (not embeddable offline), DuckDB (analytics, not OLTP).

## Consequences
Single-writer model suits the kernel (one writer thread). Heavy reads (TimeMachine, KB indexing) run in worker threads with read-only connections.

## Validation
Crash-injection tests at transaction boundaries (P-WF-6, P-SYS-2), rebuild equality tests (P-REPL-1/3), perf baseline Phase 1.
