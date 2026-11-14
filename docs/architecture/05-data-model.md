# 05 — Database Schemas

SQLite (WAL, `better-sqlite3` 13.x behind the `Storage` port; ADR 0009). All tables are `STRICT`. Light nodes implement the same logical schema over IndexedDB via the same port.

Pragmas: `journal_mode=WAL`, `synchronous=FULL` (ledger durability), `foreign_keys=ON`, `busy_timeout=5000`, `trusted_schema=OFF`. All queries are parameterized. Migrations are forward-only, numbered, checksummed and recorded in `schema_migrations`.

Status of this schema: **design**. DDL is normative for the implementation specs but may gain columns. Any change requires an ADR note.

## 1. Ledger tables (authoritative)

```sql
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 BLOB NOT NULL, applied_at INTEGER NOT NULL
) STRICT;

CREATE TABLE node_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;  -- org id, device id, suite, lifecycle

CREATE TABLE events (
  event_id      BLOB PRIMARY KEY CHECK (length(event_id) = 32),
  device_id     BLOB NOT NULL CHECK (length(device_id) = 32),
  seq           INTEGER NOT NULL CHECK (seq >= 1),
  prev_id       BLOB CHECK (prev_id IS NULL OR length(prev_id) = 32),
  hlc_wall      INTEGER NOT NULL,
  hlc_ctr       INTEGER NOT NULL CHECK (hlc_ctr >= 0),
  type          TEXT NOT NULL,
  schema_ver    INTEGER NOT NULL,
  actor         TEXT NOT NULL,
  subject       TEXT,
  header        BLOB NOT NULL,                       -- canonical JCS bytes, hashed to event_id
  sig           BLOB NOT NULL CHECK (length(sig) = 64),
  payload_hash  BLOB NOT NULL CHECK (length(payload_hash) = 32),
  payload       BLOB,                                -- NULL when shredded or not fetched
  payload_state TEXT NOT NULL CHECK (payload_state IN ('present','shredded','absent')),
  attest        BLOB,                                -- optional human-device attestation (header field, see 03 §7)
  authz_status  TEXT NOT NULL CHECK (authz_status IN ('VALID','SUSPECT')),  -- DERIVED flag, recomputed from the set (C-14)
  ingested_at   INTEGER NOT NULL,                    -- local wall clock, advisory only
  UNIQUE (device_id, seq),
  CHECK ((seq = 1 AND prev_id IS NULL) OR (seq > 1 AND prev_id IS NOT NULL))
) STRICT;
CREATE INDEX events_type_idx ON events (type, hlc_wall);
CREATE INDEX events_subject_idx ON events (subject) WHERE subject IS NOT NULL;
CREATE INDEX events_lin_idx ON events (hlc_wall, hlc_ctr, device_id, event_id);

CREATE TABLE event_deps (
  event_id BLOB NOT NULL REFERENCES events(event_id),
  dep_id   BLOB NOT NULL,                            -- may reference not-yet-present only in pending_events
  PRIMARY KEY (event_id, dep_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE chains (
  device_id BLOB PRIMARY KEY, head_seq INTEGER NOT NULL, head_id BLOB NOT NULL,
  forked INTEGER NOT NULL DEFAULT 0 CHECK (forked IN (0,1))
) STRICT;

CREATE TABLE pending_events (          -- structurally verified, waiting for deps/chain gap/authority
  event_id BLOB PRIMARY KEY, raw BLOB NOT NULL, reason TEXT NOT NULL CHECK (reason IN ('chain-gap','missing-dep','missing-authority')),
  missing BLOB, from_peer BLOB, first_seen INTEGER NOT NULL
) STRICT;

CREATE TABLE quarantine_events (       -- rejected or equivocating, kept as evidence, never applied
  event_id BLOB PRIMARY KEY, raw BLOB NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('bad-hash','bad-sig','invalid-authz','equivocation','schema','future-dated','oversize')),
  detail TEXT, from_peer BLOB, first_seen INTEGER NOT NULL
) STRICT;

CREATE TABLE equivocations (
  device_id BLOB NOT NULL, seq INTEGER NOT NULL, event_a BLOB NOT NULL, event_b BLOB NOT NULL, detected_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, seq, event_a, event_b)
) STRICT;

CREATE TABLE evidence_checkpoints (   -- signed, causal-cut based (stable under late arrivals)
  checkpoint_id BLOB PRIMARY KEY, frontier TEXT NOT NULL,          -- JSON hex array of head event ids defining the cut
  merkle_root BLOB NOT NULL, event_count INTEGER NOT NULL, signed_event BLOB NOT NULL
) STRICT;

-- Append-only enforcement (defense in depth; integrity truth is hashes and signatures)
CREATE TRIGGER events_no_update BEFORE UPDATE OF event_id, device_id, seq, prev_id, hlc_wall, hlc_ctr, type, schema_ver, actor, subject, header, sig, attest, payload_hash ON events
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
-- Shredding updates payload/payload_state only, through a dedicated, audited code path.
```

## 2. Identity and authority projections (rebuilt from ledger)

```sql
CREATE TABLE p_principals (principal_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('human','agent','service')), display TEXT NOT NULL, created_event BLOB NOT NULL) STRICT;
CREATE TABLE p_devices (device_id BLOB PRIMARY KEY, principal_id TEXT NOT NULL, platform TEXT NOT NULL, enrolled_event BLOB NOT NULL, lease_not_after INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('active','revoked','quarantined'))) STRICT;
CREATE TABLE p_roles (role_id TEXT NOT NULL, version INTEGER NOT NULL, capabilities TEXT NOT NULL /* JSON array */, defined_event BLOB NOT NULL, PRIMARY KEY (role_id, version)) STRICT;
CREATE TABLE p_grants (grant_id BLOB PRIMARY KEY, subject TEXT NOT NULL, role_id TEXT, capability TEXT, scope TEXT NOT NULL, not_before INTEGER NOT NULL, not_after INTEGER NOT NULL, issued_event BLOB NOT NULL, revoked_event BLOB) STRICT;
```

Authorization queries **do not use these tables directly for validation of incoming events**. They evaluate the causal past of the event (via a purpose-built in-memory identity state folded along the event's ancestors), because these projections represent the node's *current* view, not the event's view. The projections serve UI and fast-path local command checks.

## 3. Documents and blobs

```sql
CREATE TABLE docs (
  doc_id TEXT PRIMARY KEY, kind TEXT NOT NULL, created_event BLOB NOT NULL, acl_ref TEXT NOT NULL, archived_event BLOB
) STRICT;
CREATE TABLE doc_changes (
  doc_id TEXT NOT NULL REFERENCES docs(doc_id), change_hash BLOB NOT NULL, device_id BLOB NOT NULL,
  envelope_sig BLOB NOT NULL, auth_deps TEXT NOT NULL /* JSON hex array: signer's ledger frontier */,
  hlc_wall INTEGER NOT NULL, hlc_ctr INTEGER NOT NULL,
  change BLOB NOT NULL, deps TEXT NOT NULL /* JSON hex array */, state TEXT NOT NULL CHECK (state IN ('applied','pending','rejected')),
  PRIMARY KEY (doc_id, change_hash)
) STRICT;
CREATE TABLE doc_snapshots (doc_id TEXT NOT NULL, heads TEXT NOT NULL, snapshot BLOB NOT NULL, taken_at INTEGER NOT NULL, PRIMARY KEY (doc_id, heads)) STRICT;
CREATE TABLE blobs (hash BLOB PRIMARY KEY, size INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('present','wanted','shredded')), path TEXT, refs INTEGER NOT NULL DEFAULT 0) STRICT;
```

## 4. Domain read models (representative; each module owns its `p_<module>_*` tables)

```sql
-- FieldOps
CREATE TABLE p_tasks (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL, assignee TEXT, site TEXT, zone TEXT, due INTEGER, conflict INTEGER NOT NULL DEFAULT 0, last_event BLOB NOT NULL) STRICT;
CREATE TABLE p_incidents (incident_id TEXT PRIMARY KEY, severity INTEGER NOT NULL, state TEXT NOT NULL, declared_by TEXT NOT NULL, declared_at INTEGER NOT NULL, last_event BLOB NOT NULL) STRICT;
-- TwinForge
CREATE TABLE p_twin_entities (entity_id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, props TEXT NOT NULL, state TEXT NOT NULL, state_source TEXT NOT NULL CHECK (state_source IN ('real','simulated')), defined_event BLOB NOT NULL) STRICT;
CREATE TABLE p_twin_edges (edge_id TEXT PRIMARY KEY, src TEXT NOT NULL, dst TEXT NOT NULL, rel TEXT NOT NULL, defined_event BLOB NOT NULL) STRICT;
CREATE TABLE telemetry (stream_id TEXT NOT NULL, ts INTEGER NOT NULL, value REAL NOT NULL, quality INTEGER NOT NULL DEFAULT 0, simulated INTEGER NOT NULL CHECK (simulated IN (0,1)), PRIMARY KEY (stream_id, ts)) STRICT, WITHOUT ROWID;
-- FlowEngine
CREATE TABLE p_wf_definitions (def_id TEXT NOT NULL, version INTEGER NOT NULL, graph TEXT NOT NULL, def_hash BLOB NOT NULL, published_event BLOB NOT NULL, PRIMARY KEY (def_id, version)) STRICT;
CREATE TABLE p_wf_instances (instance_id TEXT PRIMARY KEY, def_id TEXT NOT NULL, def_version INTEGER NOT NULL, owner_device BLOB NOT NULL, epoch INTEGER NOT NULL, state TEXT NOT NULL, vars TEXT NOT NULL, last_event BLOB NOT NULL) STRICT;
CREATE TABLE p_wf_steps (instance_id TEXT NOT NULL, step_id TEXT NOT NULL, epoch INTEGER NOT NULL, state TEXT NOT NULL, effect_key TEXT, result_ref BLOB, PRIMARY KEY (instance_id, step_id, epoch)) STRICT;
CREATE TABLE p_approvals (request_id TEXT PRIMARY KEY, action TEXT NOT NULL, params_hash BLOB NOT NULL, risk INTEGER NOT NULL, required INTEGER NOT NULL, state TEXT NOT NULL, expires_at INTEGER NOT NULL, requested_by TEXT NOT NULL) STRICT;
CREATE TABLE p_approval_votes (request_id TEXT NOT NULL, approver TEXT NOT NULL, decision TEXT NOT NULL CHECK (decision IN ('grant','deny')), event_id BLOB NOT NULL, PRIMARY KEY (request_id, approver)) STRICT;
-- GhostMind
CREATE TABLE p_agent_runs (run_id TEXT PRIMARY KEY, agent TEXT NOT NULL, model_digest TEXT, state TEXT NOT NULL, started_event BLOB NOT NULL, trace_blob BLOB) STRICT;
CREATE TABLE p_proposals (proposal_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, action TEXT NOT NULL, params_hash BLOB NOT NULL, risk INTEGER NOT NULL, state TEXT NOT NULL, approval_request TEXT) STRICT;
-- Knowledge Hub (derived, not synced)
CREATE TABLE kb_chunks (chunk_id INTEGER PRIMARY KEY, source_ref TEXT NOT NULL, source_hash BLOB NOT NULL, ordinal INTEGER NOT NULL, text TEXT NOT NULL, embed_model TEXT) STRICT;
CREATE VIRTUAL TABLE kb_fts USING fts5(text, content='kb_chunks', content_rowid='chunk_id');
-- kb_vec uses sqlite-vec vec0 (EXPERIMENTAL, pre-1.0): CREATE VIRTUAL TABLE kb_vec USING vec0(embedding float[N]);
```

## 5. Effects, projections, sync, observability

```sql
CREATE TABLE effect_outbox (
  effect_key TEXT PRIMARY KEY,                    -- "<eventId>:<idx>" or "<instance>:<epoch>:<step>"
  source_event BLOB NOT NULL, kind TEXT NOT NULL, risk INTEGER NOT NULL, idempotent INTEGER NOT NULL,
  input_hash BLOB NOT NULL, state TEXT NOT NULL CHECK (state IN ('pending','awaiting_approval','running','done','failed','skipped_suspect','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0, not_before INTEGER, last_error TEXT, result_ref BLOB, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE projection_checkpoints (name TEXT NOT NULL, lin_position INTEGER NOT NULL, last_event BLOB NOT NULL, state_hash BLOB NOT NULL, snapshot BLOB NOT NULL, PRIMARY KEY (name, lin_position)) STRICT;
CREATE TABLE sync_peers (peer_device BLOB PRIMARY KEY, addr TEXT, last_seen INTEGER, bytes_in INTEGER NOT NULL DEFAULT 0, bytes_out INTEGER NOT NULL DEFAULT 0, violations INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE metrics_rollup (name TEXT NOT NULL, bucket INTEGER NOT NULL, labels TEXT NOT NULL, count INTEGER NOT NULL, sum REAL NOT NULL, min REAL, max REAL, PRIMARY KEY (name, bucket, labels)) STRICT;
```

## 6. Rebuild guarantees

- Dropping every `p_*`, `kb_*`, `projection_checkpoints` and `metrics_rollup` table and running `ghost rebuild` reproduces identical `state_hash` values (P-REPL-1/3).
- Tables that are **not** reproducible and therefore backed up as primary data: `events`, `doc_changes`, `blobs` (files), `telemetry` (within retention), `quarantine_events`, `equivocations`.
