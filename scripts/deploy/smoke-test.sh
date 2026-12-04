#!/usr/bin/env bash
# Checks a running deployment from the outside. Usage: ./scripts/deploy/smoke-test.sh https://ghostrelay.example.com
# For a local test with a self-signed certificate: INSECURE=1 ./scripts/deploy/smoke-test.sh https://localhost:8443
set -uo pipefail

base="${1:-}"
[[ -n "$base" ]] || { echo "usage: $0 <https://host[:port]>" >&2; exit 2; }
base="${base%/}"
curl_opts=(--silent --show-error --max-time 20)
[[ "${INSECURE:-0}" == "1" ]] && curl_opts+=(--insecure)

fail=0
check() { # name, ok(0/1), detail
  if [[ "$2" == "0" ]]; then printf 'PASS  %s\n' "$1"; else printf 'FAIL  %s  (%s)\n' "$1" "$3"; fail=1; fi
}
status() { curl "${curl_opts[@]}" -o /dev/null -w '%{http_code}' "$@"; }
headers() { curl "${curl_opts[@]}" -D - -o /dev/null "$@" | tr -d '\r'; }

code="$(status "$base/")";                         [[ "$code" == "200" ]]; check "home page returns 200" $? "got $code"
code="$(status "$base/api/health")";               [[ "$code" == "200" ]]; check "web liveness" $? "got $code"
body="$(curl "${curl_opts[@]}" "$base/api/ready" || true)"
[[ "$body" == *'"upstream":"ready"'* ]];           check "web reaches the hub API (/api/ready)" $? "$body"
for path in /lab /field /twin /flows /mind /verify /login; do
  code="$(status "$base$path")";                   [[ "$code" == "200" ]]; check "page $path" $? "got $code"
done
h="$(headers "$base/")"
grep -qi "^content-security-policy:.*'nonce-" <<<"$h"; check "CSP with a nonce is sent" $? "missing"
grep -qi '^strict-transport-security:' <<<"$h";    check "HSTS is sent" $? "missing"
grep -qi '^x-frame-options: DENY' <<<"$h";         check "X-Frame-Options DENY" $? "missing"
! grep -qi '^x-powered-by:' <<<"$h";               check "no X-Powered-By header" $? "present"
code="$(status "$base/hub/v1/workspaces")";        [[ "$code" == "401" ]]; check "API requires authentication (401)" $? "got $code"
code="$(status "$base/hub/v2/anything")";          [[ "$code" == "404" ]]; check "proxy only forwards /v1 (404 otherwise)" $? "got $code"
code="$(status -X POST -H 'content-type: application/json' -d '{"email":"smoke@example.test","password":"x","display_name":"x"}' "$base/hub/v1/auth/signup")"
printf 'INFO  signup endpoint answered %s (403/404/422 = closed or rejected, 201 = open)\n' "$code"

exit "$fail"
