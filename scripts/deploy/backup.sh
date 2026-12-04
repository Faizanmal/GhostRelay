#!/usr/bin/env bash
# Nightly PostgreSQL backup (custom format), 7 days retention. Run from cron as the deploy user:
#   0 3 * * * cd /opt/ghostrelay && ./scripts/deploy/backup.sh >> /var/log/ghostrelay-backup.log 2>&1
# A dump is useless without GR_KEY_ENCRYPTION_KEY: keep .env.production backed up separately.
set -euo pipefail

cd "$(dirname "$0")/../.."
dest="${GR_BACKUP_DIR:-$HOME/ghostrelay-backups}"
keep_days="${GR_BACKUP_KEEP_DAYS:-7}"
compose=(docker compose -f infra/compose.prod.yaml --env-file .env.production)

mkdir -p "$dest"
chmod 700 "$dest"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$dest/ghostrelay-$stamp.dump"

# pg_dump runs inside the container, credentials come from the container's own environment.
"${compose[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > "$file.partial"
mv "$file.partial" "$file"

# A dump that is empty or unreadable is a failed backup: verify it lists tables.
if ! "${compose[@]}" exec -T postgres pg_restore --list < "$file" | grep -q 'TABLE'; then
  echo "backup verification failed: $file has no tables" >&2
  exit 1
fi
find "$dest" -name 'ghostrelay-*.dump' -mtime "+$keep_days" -delete
echo "backup ok: $file ($(du -h "$file" | cut -f1))"
