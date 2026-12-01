"""Knowledge Hub: documents, versions, chunks, permissions (ADR 0028).

Replaces the unused placeholder `kb_chunks` (no code ever wrote to it) with a tenant-scoped,
RLS-protected index. Documents and their extracted text are the hub-side source for this module;
`kb_chunks` stays a rebuildable projection of `kb_document_versions.text`.

Revision ID: 0003
Revises: 0002
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_ROLE = "ghostrelay_app"
KB_TABLES = ("kb_documents", "kb_document_versions", "kb_chunks")

# key, description, risk tier, offline eligible, resource scoped
PERMISSIONS: tuple[tuple[str, str, int, bool, bool], ...] = (
    ("kb:read", "Search and read general knowledge documents", 0, True, True),
    ("kb:read_restricted", "Read documents classified as restricted", 1, True, True),
    ("kb:write", "Upload documents and new versions", 1, False, True),
    ("kb:manage", "Delete documents, retry and rebuild the index", 2, False, False),
    ("kb:download", "Download authorized collections for offline search", 1, False, True),
)

ROLE_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "owner": ("kb:read", "kb:read_restricted", "kb:write", "kb:manage", "kb:download"),
    "admin": ("kb:read", "kb:read_restricted", "kb:write", "kb:manage", "kb:download"),
    "operator": ("kb:read", "kb:read_restricted", "kb:write", "kb:download"),
    "field": ("kb:read", "kb:download"),
    "viewer": ("kb:read",),
    "auditor": ("kb:read", "kb:read_restricted"),
}

DEFAULT_MODEL = "hashing-v1"
DEFAULT_DIM = 256


def _sql(statement: str) -> None:
    op.execute(statement)


def upgrade() -> None:
    _sql("DROP INDEX IF EXISTS ix_kb_chunks_fts")
    _sql("DROP TABLE kb_chunks")

    _sql("""
    CREATE TABLE kb_documents (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
      doc_type text NOT NULL DEFAULT 'other'
        CHECK (doc_type IN ('manual','policy','sop','maintenance','inspection','incident','report','other')),
      collection text NOT NULL DEFAULT 'general' CHECK (collection ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
      classification text NOT NULL DEFAULT 'general' CHECK (classification IN ('general','restricted')),
      resource_id uuid,
      tags text[] NOT NULL DEFAULT '{}',
      source_ref text CHECK (source_ref IS NULL OR length(source_ref) BETWEEN 1 AND 200),
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted')),
      current_version integer NOT NULL DEFAULT 0,
      latest_version integer NOT NULL DEFAULT 0,
      created_by uuid REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      UNIQUE (workspace_id, id),
      FOREIGN KEY (workspace_id, resource_id) REFERENCES resources(workspace_id, id) ON DELETE RESTRICT
    );
    CREATE UNIQUE INDEX ux_kb_documents_source_ref
      ON kb_documents (workspace_id, source_ref) WHERE source_ref IS NOT NULL AND status = 'active';
    CREATE INDEX ix_kb_documents_listing ON kb_documents (workspace_id, status, collection, updated_at DESC);

    CREATE TABLE kb_document_versions (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      document_id uuid NOT NULL,
      version integer NOT NULL CHECK (version >= 1),
      filename text NOT NULL CHECK (length(filename) BETWEEN 1 AND 255),
      media_type text NOT NULL,
      size_bytes integer NOT NULL CHECK (size_bytes >= 0),
      content_sha256 bytea NOT NULL CHECK (length(content_sha256) = 32),
      raw bytea,
      text text,
      text_sha256 bytea CHECK (text_sha256 IS NULL OR length(text_sha256) = 32),
      extractor text,
      status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','indexed','failed')),
      embed_state text NOT NULL DEFAULT 'pending' CHECK (embed_state IN ('pending','done','failed','skipped')),
      embed_model text,
      chunk_count integer NOT NULL DEFAULT 0,
      attempts integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL DEFAULT 4,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      locked_until timestamptz,
      last_error text,
      metadata jsonb NOT NULL DEFAULT '{}',
      note text NOT NULL DEFAULT '',
      created_by uuid REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      indexed_at timestamptz,
      superseded_at timestamptz,
      UNIQUE (workspace_id, id),
      UNIQUE (document_id, version),
      FOREIGN KEY (workspace_id, document_id) REFERENCES kb_documents(workspace_id, id) ON DELETE CASCADE
    );
    CREATE INDEX ix_kb_versions_queue ON kb_document_versions (status, next_attempt_at)
      WHERE status IN ('queued','processing');
    CREATE INDEX ix_kb_versions_embed ON kb_document_versions (embed_state)
      WHERE status = 'indexed' AND embed_state IN ('pending','failed');

    CREATE TABLE kb_chunks (
      id text NOT NULL CHECK (length(id) = 32),
      workspace_id uuid NOT NULL,
      document_id uuid NOT NULL,
      version_id uuid NOT NULL,
      ordinal integer NOT NULL CHECK (ordinal >= 0),
      heading text NOT NULL DEFAULT '',
      start_char integer NOT NULL CHECK (start_char >= 0),
      end_char integer NOT NULL CHECK (end_char > start_char),
      text text NOT NULL,
      content_sha256 bytea NOT NULL CHECK (length(content_sha256) = 32),
      embed_model text,
      embedding vector,
      tsv tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('english', heading), 'B') || setweight(to_tsvector('english', text), 'A')
      ) STORED,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (workspace_id, id),
      UNIQUE (version_id, ordinal),
      FOREIGN KEY (workspace_id, version_id) REFERENCES kb_document_versions(workspace_id, id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id, document_id) REFERENCES kb_documents(workspace_id, id) ON DELETE CASCADE
    );
    COMMENT ON TABLE kb_chunks IS
      'DERIVED retrieval index. Rebuild from kb_document_versions.text. Not a source of truth.';
    CREATE INDEX ix_kb_chunks_tsv ON kb_chunks USING gin (tsv);
    CREATE INDEX ix_kb_chunks_document ON kb_chunks (document_id, version_id);
    CREATE INDEX ix_kb_chunks_content ON kb_chunks (document_id, content_sha256, embed_model);
    """)
    # HNSW for the built-in model. Expression index with a fixed-dimension cast; other models are
    # served by an exact scan until `ghostrelay-api kb-index` creates their partial index.
    _sql(
        f"CREATE INDEX ix_kb_chunks_hnsw_default ON kb_chunks "
        f"USING hnsw ((embedding::vector({DEFAULT_DIM})) vector_cosine_ops) "
        f"WHERE embed_model = '{DEFAULT_MODEL}'"
    )

    # Pre-tenant claim of the next job. SECURITY DEFINER, returns ids only, pinned search_path.
    _sql(f"""
    CREATE FUNCTION kb_claim_job(p_lease_seconds integer, p_workspace uuid DEFAULT NULL)
    RETURNS TABLE (workspace_id uuid, version_id uuid)
    LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      UPDATE kb_document_versions v
      SET status = 'processing', locked_until = now() + make_interval(secs => p_lease_seconds),
          attempts = v.attempts + 1
      WHERE v.id = (
        SELECT id FROM kb_document_versions
        WHERE ((status = 'queued' AND next_attempt_at <= now())
           OR (status = 'processing' AND locked_until < now()))
          AND (p_workspace IS NULL OR workspace_id = p_workspace)
        ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING v.workspace_id, v.id $$;
    CREATE FUNCTION kb_pending_embeddings(p_limit integer)
    RETURNS TABLE (workspace_id uuid, version_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT v.workspace_id, v.id FROM kb_document_versions v
      JOIN kb_documents d ON d.id = v.document_id AND d.current_version = v.version
      WHERE v.status = 'indexed' AND v.embed_state IN ('pending', 'failed')
      ORDER BY v.indexed_at LIMIT p_limit $$;
    REVOKE ALL ON FUNCTION kb_claim_job(integer, uuid), kb_pending_embeddings(integer) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION kb_claim_job(integer, uuid), kb_pending_embeddings(integer) TO {APP_ROLE};
    """)

    _sql(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {', '.join(KB_TABLES)} TO {APP_ROLE}")
    for table in KB_TABLES:
        _sql(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        _sql(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        _sql(
            f"CREATE POLICY tenant_isolation ON {table} "
            "USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id())"
        )

    values = ",".join(
        f"('{k}', '{d}', {t}, {str(o).lower()}, {str(r).lower()})" for k, d, t, o, r in PERMISSIONS
    )
    _sql(
        "INSERT INTO permissions (key, description, risk_tier, offline_eligible, resource_scoped) "
        f"VALUES {values}"
    )
    # Existing workspaces: extend their system roles. New workspaces get this from rbac.SYSTEM_ROLES.
    _sql("SELECT set_config('row_security', 'off', true)")
    for role_key, perms in ROLE_PERMISSIONS.items():
        for perm in perms:
            _sql(
                "INSERT INTO role_permissions (workspace_id, role_id, permission_key) "
                f"SELECT workspace_id, id, '{perm}' FROM roles "
                f"WHERE is_system AND key = '{role_key}' ON CONFLICT DO NOTHING"
            )


def downgrade() -> None:
    _sql("SELECT set_config('row_security', 'off', true)")
    keys = ", ".join(f"'{p[0]}'" for p in PERMISSIONS)
    _sql(f"DELETE FROM role_permissions WHERE permission_key IN ({keys})")
    _sql(f"DELETE FROM permissions WHERE key IN ({keys})")
    _sql("DROP FUNCTION IF EXISTS kb_pending_embeddings(integer)")
    _sql("DROP FUNCTION IF EXISTS kb_claim_job(integer, uuid)")
    _sql("DROP TABLE kb_chunks")
    _sql("DROP TABLE kb_document_versions")
    _sql("DROP TABLE kb_documents")
    # Restore the 0001 placeholder so the 0002 downgrade (which revokes on it) still works.
    _sql("""
    CREATE TABLE kb_chunks (
      id bigserial PRIMARY KEY,
      source_ref text NOT NULL,
      source_hash bytea NOT NULL,
      ordinal integer NOT NULL,
      text text NOT NULL,
      embed_model varchar(200) NOT NULL DEFAULT '',
      embedding vector,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_kb_chunks_source_ordinal_model UNIQUE (source_ref, ordinal, embed_model)
    );
    CREATE INDEX ix_kb_chunks_fts ON kb_chunks USING gin (to_tsvector('simple', text));
    """)
    _sql(f"GRANT SELECT, INSERT, UPDATE, DELETE ON kb_chunks TO {APP_ROLE}")
    _sql(f"GRANT USAGE ON SEQUENCE kb_chunks_id_seq TO {APP_ROLE}")
