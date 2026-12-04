#!/usr/bin/env bash
# Restores a backup made by backup.sh. DESTRUCTIVE: replaces the whole application database.
#   ./scripts/deploy/restore.sh ~/ghostrelay-backups/ghostrelay-20261204T030000Z.dump --i-understand
# Works on the same server and on a fresh one (the cluster-wide role the app uses is created if missing,
# because pg_dump does not include roles). Needs the SAME GR_KEY_ENCRYPTION_KEY as when the dump was made.
set -euo pipefail

dump="${1:-}"
flag="${2:-}"
if [[ -z "$dump" || ! -f "$dump" ]]; then
  echo "usage: $0 <backup.dump> --i-understand" >&2
  exit 2
fi
if [[ "$flag" != "--i-understand" ]]; then
  echo "This replaces the current database with the contents of $dump." >&2
  echo "Re-run with --i-understand as the second argument to continue." >&2
  exit 2
fi

cd "$(dirname "$0")/../.."
dc=(docker compose -f infra/compose.prod.yaml --env-file .env.production)
pg=("${dc[@]}" exec -T postgres)

# Refuse a file that is not a PostgreSQL custom-format dump before anything is dropped.
if ! "${pg[@]}" pg_restore --list < "$dump" | grep -q 'TABLE'; then
  echo "$dump is not a readable dump with tables. Nothing was changed." >&2
  exit 1
fi

"${dc[@]}" up -d postgres
"${dc[@]}" stop web api caddy 2>/dev/null || true

"${pg[@]}" sh -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -q \
  -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '"'"'ghostrelay_app'"'"') THEN CREATE ROLE ghostrelay_app NOLOGIN NOBYPASSRLS; END IF; END \$\$" \
  -c "DROP DATABASE IF EXISTS \"$POSTGRES_DB\" WITH (FORCE)" \
  -c "CREATE DATABASE \"$POSTGRES_DB\""'
"${pg[@]}" sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < "$dump"

"${dc[@]}" up -d
echo "restore ok from $dump. Check: ./scripts/deploy/smoke-test.sh https://<your-domain>"
