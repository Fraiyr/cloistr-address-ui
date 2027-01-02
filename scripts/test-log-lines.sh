#!/bin/sh
# What the web server writes about a visit: the route and the status, and
# nothing about the visitor.
#
#   scripts/test-log-lines.sh [image]
#
# The image defaults to the base image, with this repo's template mounted.
# Needs docker and curl. Exits non-zero on the first failure.
set -eu
cd "$(dirname "$0")/.."
NAME=me-ui-log-$$
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
fail() { echo "FAIL: $*" >&2; docker logs "$NAME" 2>&1 | tail -5 >&2; exit 1; }

docker run -d --name "$NAME" -p 127.0.0.1::8080 -e NGINX_ENVSUBST_FILTER=^CLOISTR_ \
  $(for v in RELAY_URL SIGNER_URL BLOSSOM_URL DISCOVERY_URL APP_URL ENVIRONMENT NIP05_DOMAIN BASE_DOMAIN; do printf -- '-e CLOISTR_%s= ' $v; done) \
  -v "$PWD/nginx.conf.template:/etc/nginx/templates/default.conf.template:ro" \
  "${1:-nginxinc/nginx-unprivileged:alpine}" >/dev/null
PORT=$(docker port "$NAME" 8080 | sed 's/.*://')
i=0; until curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do i=$((i + 1)); [ $i -lt 30 ] || fail "did not start"; sleep 0.5; done

visit() { curl -s -o /dev/null -A 'SomeBrowser/99' -e 'https://elsewhere.example/page' -H 'X-Forwarded-For: 203.0.113.77' -H 'Cookie: auth_token=the-cookie' "http://127.0.0.1:$PORT$1"; }
for p in '/' '/dashboard?from=anna' '/purchase/anna' '/success/anna?token=the-token' '/lookup' '/anna.png' '/%61nna/../x' '/assets/none.js'; do visit "$p"; done
curl -s -o /dev/null -X 'BAD METHOD' "http://127.0.0.1:$PORT/anna" || true
sleep 1
LINES=$(docker logs "$NAME" 2>&1)
for never in anna SomeBrowser elsewhere 203.0.113.77 the-cookie the-token 127.0.0.1 172.17.; do
  if printf '%s' "$LINES" | grep -F -- "$never" >/dev/null; then fail "a line holds $never"; fi
done
for kept in '"route":"/purchase/:name","status":200' '"route":"/dashboard","status":200' '"route":"other"'; do
  printf '%s' "$LINES" | grep -F -- "$kept" >/dev/null || fail "no line holds $kept"
done
echo "ok: $(printf '%s\n' "$LINES" | grep -c '"route"') lines, nothing about the visitor"
