"""Identity, workspaces, memberships, roles, devices, grants, sessions, audit. RLS tenant isolation.

ADR 0020. Account-plane tables (users, sessions, invitations, nonces) are authoritative on the hub.
Workspace authority changes are recorded as signed, hash-chained audit events.

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-14 18:00:00
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_ROLE = "ghostrelay_app"

TENANT_TABLES = (
    "workspace_keys",
    "roles",
    "role_permissions",
    "resources",
    "role_bindings",
    "invitations",
    "devices",
    "device_keys",
    "device_enrollments",
    "authorization_grants",
    "request_nonces",
)

PERMISSIONS: tuple[tuple[str, str, int, bool, bool], ...] = (
    # key, description, risk tier, offline eligible, resource scoped
    ("workspace:read", "View workspace details", 0, True, False),
    ("workspace:manage", "Change workspace settings and keys", 2, False, False),
    ("members:read", "View members and roles", 0, True, False),
    ("members:invite", "Invite people to the workspace", 2, False, False),
    ("members:manage", "Change roles, suspend or remove members", 2, False, False),
    ("roles:read", "View roles and permissions", 0, True, False),
    ("resources:read", "View sites and zones", 0, True, True),
    ("resources:manage", "Create and edit sites and zones", 1, False, True),
    ("devices:read", "View all devices in the workspace", 0, True, False),
    ("devices:enroll", "Enroll own devices", 1, False, False),
    ("devices:approve", "Approve pending devices", 2, False, False),
    ("devices:manage", "Suspend, revoke devices and grants", 2, False, False),
    ("grants:issue_offline", "Request offline grants for own trusted devices", 1, False, False),
    ("audit:read", "Read the workspace audit history", 0, True, False),
    ("tasks:read", "Read field tasks", 0, True, True),
    ("tasks:write", "Create and update field tasks", 1, True, True),
    ("twin:read", "Read digital twin state", 0, True, True),
    ("blobs:read", "Download attachments", 0, True, True),
    ("blobs:write", "Upload attachments", 1, True, True),
    ("sync:replicate", "Replicate workspace data between devices", 1, True, False),
    ("approvals:grant", "Approve consequential actions (human only)", 2, False, False),
)


def _sql(statement: str) -> None:
    op.execute(statement)


def upgrade() -> None:
    _sql(f"""
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN
        CREATE ROLE {APP_ROLE} NOLOGIN NOBYPASSRLS;
      END IF;
    END $$;
    """)
    # Lets a non-superuser migration owner `SET ROLE ghostrelay_app` (no-op for superusers).
    _sql(f"GRANT {APP_ROLE} TO CURRENT_USER")

    _sql("""
    CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
    CREATE FUNCTION app_workspace_id() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;
    """)

    # ---------------------------------------------------------------- account plane
    _sql("""
    CREATE TABLE users (
      id uuid PRIMARY KEY,
      email text NOT NULL CHECK (length(email) BETWEEN 3 AND 320),
      email_normalized text NOT NULL UNIQUE,
      display_name text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 120),
      password_hash text,
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
      failed_login_count integer NOT NULL DEFAULT 0 CHECK (failed_login_count >= 0),
      locked_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE user_identities (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider text NOT NULL,
      subject text NOT NULL,
      email text,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (provider, subject)
    );
    CREATE TABLE sessions (
      id uuid PRIMARY KEY,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
      auth_method text NOT NULL CHECK (auth_method IN ('password', 'oidc')),
      created_at timestamptz NOT NULL,
      last_seen_at timestamptz NOT NULL,
      idle_expires_at timestamptz NOT NULL,
      absolute_expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      revoked_reason text,
      ip text,
      user_agent text
    );
    CREATE INDEX ix_sessions_user ON sessions (user_id, created_at DESC);
    CREATE TABLE oidc_states (
      state_hash bytea PRIMARY KEY CHECK (length(state_hash) = 32),
      nonce text NOT NULL,
      code_verifier text NOT NULL,
      next_path text NOT NULL,
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    );
    CREATE TABLE permissions (
      key text PRIMARY KEY,
      description text NOT NULL,
      risk_tier smallint NOT NULL CHECK (risk_tier BETWEEN 0 AND 3),
      offline_eligible boolean NOT NULL,
      resource_scoped boolean NOT NULL,
      CHECK (NOT offline_eligible OR risk_tier <= 1)
    );
    """)
    values = ",".join(
        f"('{k}', '{d}', {t}, {str(o).lower()}, {str(r).lower()})" for k, d, t, o, r in PERMISSIONS
    )
    _sql(
        f"INSERT INTO permissions (key, description, risk_tier, offline_eligible, resource_scoped) VALUES {values}"
    )

    # ---------------------------------------------------------------- tenant plane
    _sql(r"""
    CREATE TABLE workspaces (
      id uuid PRIMARY KEY,
      slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
      status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
      offline_grant_ttl_seconds integer NOT NULL DEFAULT 86400
        CHECK (offline_grant_ttl_seconds BETWEEN 300 AND 604800),
      revocation_epoch bigint NOT NULL DEFAULT 0,
      created_by uuid NOT NULL REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE workspace_keys (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      algorithm text NOT NULL DEFAULT 'Ed25519' CHECK (algorithm = 'Ed25519'),
      public_key bytea NOT NULL CHECK (length(public_key) = 32),
      private_key_ciphertext bytea NOT NULL,
      private_key_nonce bytea NOT NULL CHECK (length(private_key_nonce) = 12),
      status text NOT NULL CHECK (status IN ('active', 'retired')),
      created_at timestamptz NOT NULL DEFAULT now(),
      retired_at timestamptz,
      UNIQUE (workspace_id, id)
    );
    CREATE UNIQUE INDEX ux_workspace_keys_one_active ON workspace_keys (workspace_id) WHERE status = 'active';

    CREATE TABLE memberships (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status text NOT NULL CHECK (status IN ('active', 'suspended')),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_id, user_id),
      UNIQUE (workspace_id, id)
    );
    CREATE INDEX ix_memberships_user ON memberships (user_id);

    CREATE TABLE roles (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_-]{1,39}$'),
      name text NOT NULL,
      description text NOT NULL DEFAULT '',
      is_system boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_id, key),
      UNIQUE (workspace_id, id)
    );
    CREATE TABLE role_permissions (
      workspace_id uuid NOT NULL,
      role_id uuid NOT NULL,
      permission_key text NOT NULL REFERENCES permissions(key),
      PRIMARY KEY (role_id, permission_key),
      FOREIGN KEY (workspace_id, role_id) REFERENCES roles(workspace_id, id) ON DELETE CASCADE
    );

    CREATE TABLE resources (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      type text NOT NULL CHECK (type IN ('site', 'zone')),
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
      parent_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (workspace_id, id),
      FOREIGN KEY (workspace_id, parent_id) REFERENCES resources(workspace_id, id) ON DELETE CASCADE,
      CHECK ((type = 'site' AND parent_id IS NULL) OR (type = 'zone' AND parent_id IS NOT NULL))
    );

    CREATE TABLE role_bindings (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      membership_id uuid NOT NULL,
      role_id uuid NOT NULL,
      resource_id uuid,
      created_by uuid REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(),
      FOREIGN KEY (workspace_id, membership_id) REFERENCES memberships(workspace_id, id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id, role_id) REFERENCES roles(workspace_id, id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id, resource_id) REFERENCES resources(workspace_id, id) ON DELETE CASCADE,
      UNIQUE NULLS NOT DISTINCT (membership_id, role_id, resource_id)
    );

    CREATE TABLE invitations (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      email_normalized text NOT NULL,
      role_id uuid NOT NULL,
      resource_id uuid,
      token_hash bytea NOT NULL UNIQUE CHECK (length(token_hash) = 32),
      invited_by uuid NOT NULL REFERENCES users(id),
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      accepted_at timestamptz,
      accepted_by uuid REFERENCES users(id),
      revoked_at timestamptz,
      FOREIGN KEY (workspace_id, role_id) REFERENCES roles(workspace_id, id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id, resource_id) REFERENCES resources(workspace_id, id) ON DELETE CASCADE
    );

    CREATE TABLE devices (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      membership_id uuid NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id),
      name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      platform text NOT NULL CHECK (length(platform) BETWEEN 1 AND 80),
      key_storage text NOT NULL
        CHECK (key_storage IN ('webcrypto-nonextractable', 'os-keystore', 'hardware', 'software')),
      status text NOT NULL CHECK (status IN ('pending', 'trusted', 'suspended', 'revoked')),
      sas text NOT NULL,
      enrolled_at timestamptz NOT NULL,
      approved_at timestamptz,
      approved_by uuid REFERENCES users(id),
      suspended_at timestamptz,
      revoked_at timestamptz,
      revoked_by uuid REFERENCES users(id),
      revoked_reason text,
      last_seen_at timestamptz,
      UNIQUE (workspace_id, id),
      FOREIGN KEY (workspace_id, membership_id) REFERENCES memberships(workspace_id, id) ON DELETE CASCADE
    );
    CREATE TABLE device_keys (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      device_id uuid NOT NULL,
      algorithm text NOT NULL DEFAULT 'Ed25519' CHECK (algorithm = 'Ed25519'),
      public_key bytea NOT NULL CHECK (length(public_key) = 32),
      status text NOT NULL CHECK (status IN ('active', 'rotated', 'revoked')),
      created_at timestamptz NOT NULL DEFAULT now(),
      revoked_at timestamptz,
      UNIQUE (workspace_id, public_key),
      FOREIGN KEY (workspace_id, device_id) REFERENCES devices(workspace_id, id) ON DELETE CASCADE
    );
    CREATE TABLE device_enrollments (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      membership_id uuid NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id),
      public_key bytea NOT NULL CHECK (length(public_key) = 32),
      name text NOT NULL,
      platform text NOT NULL,
      key_storage text NOT NULL,
      challenge bytea NOT NULL CHECK (length(challenge) = 32),
      sas text NOT NULL,
      created_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      completed_at timestamptz,
      device_id uuid,
      FOREIGN KEY (workspace_id, membership_id) REFERENCES memberships(workspace_id, id) ON DELETE CASCADE
    );

    CREATE TABLE authorization_grants (
      id uuid PRIMARY KEY,
      workspace_id uuid NOT NULL,
      device_id uuid NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id),
      key_id uuid NOT NULL,
      capabilities text[] NOT NULL,
      issued_at timestamptz NOT NULL,
      not_before timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      revoked_by uuid REFERENCES users(id),
      revoked_reason text,
      CHECK (expires_at > not_before),
      FOREIGN KEY (workspace_id, device_id) REFERENCES devices(workspace_id, id) ON DELETE CASCADE,
      FOREIGN KEY (workspace_id, key_id) REFERENCES workspace_keys(workspace_id, id)
    );
    CREATE INDEX ix_grants_device ON authorization_grants (workspace_id, device_id);

    CREATE TABLE request_nonces (
      workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      device_id uuid NOT NULL,
      nonce text NOT NULL,
      expires_at timestamptz NOT NULL,
      PRIMARY KEY (device_id, nonce)
    );

    CREATE TABLE audit_events (
      id bigserial PRIMARY KEY,
      workspace_id uuid REFERENCES workspaces(id),
      chain text NOT NULL,
      seq bigint NOT NULL CHECK (seq >= 1),
      actor_user_id uuid,
      actor_device_id uuid,
      action text NOT NULL,
      target_type text,
      target_id text,
      outcome text NOT NULL CHECK (outcome IN ('success', 'denied', 'failure')),
      ip text,
      user_agent text,
      request_id text,
      details jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL,
      prev_hash bytea,
      hash bytea NOT NULL CHECK (length(hash) = 32),
      key_id uuid,
      signature bytea,
      UNIQUE (chain, seq),
      CHECK ((seq = 1) = (prev_hash IS NULL))
    );
    CREATE INDEX ix_audit_ws ON audit_events (workspace_id, seq DESC);
    CREATE INDEX ix_audit_actor ON audit_events (actor_user_id, id DESC);

    CREATE FUNCTION audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'audit_events is append-only' USING ERRCODE = 'insufficient_privilege';
    END $$;
    CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
      FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
    """)

    # ---------------------------------------------------------------- privileges
    tables = (
        "users",
        "user_identities",
        "sessions",
        "oidc_states",
        "workspaces",
        "memberships",
        *TENANT_TABLES,
    )
    _sql(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {', '.join(tables)} TO {APP_ROLE}")
    _sql(f"GRANT SELECT ON permissions TO {APP_ROLE}")
    _sql(f"GRANT SELECT, INSERT ON audit_events TO {APP_ROLE}")
    _sql(f"GRANT USAGE ON SEQUENCE audit_events_id_seq TO {APP_ROLE}")
    _sql(f"GRANT SELECT, INSERT, UPDATE, DELETE ON hub_event_mirror, kb_chunks TO {APP_ROLE}")
    _sql(f"GRANT USAGE ON SEQUENCE kb_chunks_id_seq TO {APP_ROLE}")

    # ---------------------------------------------------------------- row-level security
    for table in (
        *TENANT_TABLES,
        "workspaces",
        "memberships",
        "users",
        "user_identities",
        "sessions",
        "audit_events",
    ):
        _sql(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        _sql(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    for table in TENANT_TABLES:
        _sql(
            f"CREATE POLICY tenant_isolation ON {table} "
            "USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id())"
        )
    _sql("""
    CREATE POLICY ws_select ON workspaces FOR SELECT USING (
      id = app_workspace_id()
      OR EXISTS (SELECT 1 FROM memberships m
                 WHERE m.workspace_id = workspaces.id AND m.user_id = app_user_id() AND m.status = 'active'));
    CREATE POLICY ws_insert ON workspaces FOR INSERT
      WITH CHECK (id = app_workspace_id() AND created_by = app_user_id());
    CREATE POLICY ws_update ON workspaces FOR UPDATE
      USING (id = app_workspace_id()) WITH CHECK (id = app_workspace_id());

    CREATE POLICY m_select ON memberships FOR SELECT
      USING (workspace_id = app_workspace_id() OR user_id = app_user_id());
    CREATE POLICY m_insert ON memberships FOR INSERT WITH CHECK (workspace_id = app_workspace_id());
    CREATE POLICY m_update ON memberships FOR UPDATE
      USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id());
    CREATE POLICY m_delete ON memberships FOR DELETE USING (workspace_id = app_workspace_id());

    CREATE POLICY u_select ON users FOR SELECT USING (
      id = app_user_id()
      OR EXISTS (SELECT 1 FROM memberships m
                 WHERE m.user_id = users.id AND m.workspace_id = app_workspace_id()));
    CREATE POLICY u_insert ON users FOR INSERT WITH CHECK (id = app_user_id());
    CREATE POLICY u_update ON users FOR UPDATE USING (id = app_user_id()) WITH CHECK (id = app_user_id());

    CREATE POLICY own_rows ON user_identities USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());
    CREATE POLICY own_rows ON sessions USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());

    CREATE POLICY a_select ON audit_events FOR SELECT USING (
      (workspace_id IS NOT NULL AND workspace_id = app_workspace_id())
      OR (workspace_id IS NULL AND actor_user_id = app_user_id()));
    CREATE POLICY a_insert ON audit_events FOR INSERT
      WITH CHECK (workspace_id IS NULL OR workspace_id = app_workspace_id());
    """)

    # ---------------------------------------------------------------- pre-tenant lookups
    # Narrow SECURITY DEFINER functions: the only way to read across tenants, each returning the
    # minimum needed to establish a context. search_path is pinned to prevent hijacking.
    _sql("""
    CREATE FUNCTION auth_find_user_by_email(p_email text)
    RETURNS TABLE (id uuid, password_hash text, status text, failed_login_count integer, locked_until timestamptz)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT u.id, u.password_hash, u.status, u.failed_login_count, u.locked_until
      FROM users u WHERE u.email_normalized = p_email $$;

    CREATE FUNCTION auth_resolve_session(p_token_hash bytea)
    RETURNS TABLE (session_id uuid, user_id uuid, idle_expires_at timestamptz,
                   absolute_expires_at timestamptz, revoked_at timestamptz, user_status text)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT s.id, s.user_id, s.idle_expires_at, s.absolute_expires_at, s.revoked_at, u.status
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = p_token_hash $$;

    CREATE FUNCTION auth_resolve_device(p_device_id uuid)
    RETURNS TABLE (workspace_id uuid, device_id uuid, user_id uuid, membership_id uuid,
                   device_status text, membership_status text, public_key bytea)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT d.workspace_id, d.id, d.user_id, d.membership_id, d.status, m.status, k.public_key
      FROM devices d
      JOIN memberships m ON m.workspace_id = d.workspace_id AND m.id = d.membership_id
      JOIN device_keys k ON k.workspace_id = d.workspace_id AND k.device_id = d.id AND k.status = 'active'
      WHERE d.id = p_device_id $$;

    CREATE FUNCTION auth_resolve_invitation(p_token_hash bytea)
    RETURNS TABLE (id uuid, workspace_id uuid, workspace_name text, workspace_slug text,
                   email_normalized text, role_key text, role_name text, resource_id uuid,
                   expires_at timestamptz, accepted_at timestamptz, revoked_at timestamptz)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT i.id, i.workspace_id, w.name, w.slug, i.email_normalized, r.key, r.name, i.resource_id,
             i.expires_at, i.accepted_at, i.revoked_at
      FROM invitations i
      JOIN workspaces w ON w.id = i.workspace_id
      JOIN roles r ON r.workspace_id = i.workspace_id AND r.id = i.role_id
      WHERE i.token_hash = p_token_hash $$;

    CREATE FUNCTION auth_find_identity(p_provider text, p_subject text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT user_id FROM user_identities WHERE provider = p_provider AND subject = p_subject $$;

    CREATE FUNCTION audit_chain_head(p_chain text) RETURNS TABLE (seq bigint, hash bytea)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
      SELECT a.seq, a.hash FROM audit_events a WHERE a.chain = p_chain ORDER BY a.seq DESC LIMIT 1 $$;
    """)
    for fn in (
        "auth_find_user_by_email(text)",
        "auth_resolve_session(bytea)",
        "auth_resolve_device(uuid)",
        "auth_resolve_invitation(bytea)",
        "auth_find_identity(text, text)",
        "audit_chain_head(text)",
    ):
        _sql(f"REVOKE ALL ON FUNCTION {fn} FROM PUBLIC")
        _sql(f"GRANT EXECUTE ON FUNCTION {fn} TO {APP_ROLE}")


def downgrade() -> None:
    for fn in (
        "audit_chain_head(text)",
        "auth_find_identity(text, text)",
        "auth_resolve_invitation(bytea)",
        "auth_resolve_device(uuid)",
        "auth_resolve_session(bytea)",
        "auth_find_user_by_email(text)",
    ):
        _sql(f"DROP FUNCTION IF EXISTS {fn}")
    for table in (
        "audit_events",
        "request_nonces",
        "authorization_grants",
        "device_enrollments",
        "device_keys",
        "devices",
        "invitations",
        "role_bindings",
        "resources",
        "role_permissions",
        "roles",
        "memberships",
        "workspace_keys",
        "workspaces",
        "permissions",
        "oidc_states",
        "sessions",
        "user_identities",
        "users",
    ):
        _sql(f"DROP TABLE IF EXISTS {table} CASCADE")
    _sql("DROP FUNCTION IF EXISTS audit_events_append_only()")
    _sql("DROP FUNCTION IF EXISTS app_workspace_id()")
    _sql("DROP FUNCTION IF EXISTS app_user_id()")
    _sql(f"REVOKE ALL ON hub_event_mirror, kb_chunks FROM {APP_ROLE}")
    _sql(f"REVOKE ALL ON SEQUENCE kb_chunks_id_seq FROM {APP_ROLE}")
    # Roles are cluster-wide. If another database on this server still uses the role (for example a
    # scratch database in the integration tests, or a second workspace database), keep it.
    _sql(
        f"""
        DO $$ BEGIN
            DROP ROLE IF EXISTS {APP_ROLE};
        EXCEPTION WHEN dependent_objects_still_exist THEN
            RAISE NOTICE 'role {APP_ROLE} is still used by another database; kept';
        END $$
        """
    )
