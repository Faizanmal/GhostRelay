#!/usr/bin/env bash
# Creates .env.production with freshly generated secrets.
#   ./scripts/deploy/make-env.sh ghostrelay.example.com
# Refuses to overwrite an existing file (regenerating the key would make the database unreadable).
set -euo pipefail

domain="${1:-}"
if [[ -z "$domain" || ! "$domain" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ ]]; then
  echo "usage: $0 <domain>   e.g. $0 ghostrelay.example.com" >&2
  exit 2
fi
cd "$(dirname "$0")/../.."
out=".env.production"
if [[ -e "$out" ]]; then
  echo "$out already exists. Not overwriting it: its key encrypts the database." >&2
  exit 1
fi
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }

umask 077
pg_password="$(openssl rand -hex 24)"                                          # 48 hex chars, URL-safe
kek="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')"                  # 32 bytes, base64url, no padding

sed \
  -e "s|^GR_DOMAIN=.*|GR_DOMAIN=${domain}|" \
  -e "s|^GR_POSTGRES_PASSWORD=.*|GR_POSTGRES_PASSWORD=${pg_password}|" \
  -e "s|^GR_KEY_ENCRYPTION_KEY=.*|GR_KEY_ENCRYPTION_KEY=${kek}|" \
  .env.production.example > "$out"
chmod 600 "$out"

if grep -q 'CHANGE_ME' "$out"; then
  echo "unreplaced placeholder left in $out" >&2
  rm -f "$out"
  exit 1
fi
echo "Created $out (mode 600) for ${domain}."
echo "IMPORTANT: copy $out to a password manager or another machine now. Without GR_KEY_ENCRYPTION_KEY the"
echo "database cannot be decrypted. Secret values are not printed."
