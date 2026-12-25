#!/usr/bin/env bash
# Check a built worker image before it is published (issue #102). Needs Docker,
# no network and no real settings: the values below are placeholders.
#
# Usage: check-worker-image.sh <image> <expected-full-commit>
set -euo pipefail

image="${1:?usage: check-worker-image.sh <image> <commit>}"
commit="${2:?usage: check-worker-image.sh <image> <commit>}"
name="crm-worker-check-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT

fail() { echo "not ok - $1" >&2; exit 1; }

# Every module loads, and missing settings are refused by name.
out="$(docker run --rm --init "$image" node workers/crm-worker-supabase.mjs help 2>&1)" \
  && fail "a job without settings must not succeed"
grep -q 'SUPABASE_URL' <<<"$out" || fail "expected the missing-settings error, got: $out"
grep -q "commit ${commit}" <<<"$out" || fail "the first log line does not name commit ${commit}"
echo "ok - loads, names its commit and refuses missing settings"

files="$(docker run --rm "$image" find /app -path /app/node_modules -prune -o -type f -print)"
if grep -E '\.env|\.test\.|/\.git|shared-db|fake-supabase|test-vectors' <<<"$files"; then fail "files that must not ship"; fi
grep -qx '/app/shared/crm-rules/domains.mjs' <<<"$files" || fail "shared rules are missing"
echo "ok - file list"

[ "$(docker run --rm "$image" id -u)" = "1000" ] || fail "must run as uid 1000"
echo "ok - runs as uid 1000"

# The service answers, says which commit it is, and is honest that this
# placeholder database is down.
docker run -d --name "$name" --network none \
  -e SUPABASE_URL=http://127.0.0.1:9 -e SUPABASE_SERVICE_ROLE_KEY=placeholder \
  -e FIREFLIES_API_KEY=placeholder -e FIREFLIES_WEBHOOK_SECRET=placeholder \
  -e OPENROUTER_API_KEY=placeholder -e SCALEDOWN_API_KEY=placeholder "$image" >/dev/null
body=""
for _ in $(seq 1 20); do
  body="$(docker exec "$name" node -e \
    'fetch("http://127.0.0.1:8787/health").then(async r=>console.log(r.status,await r.text()))' 2>/dev/null)" && break
  sleep 1
done
[ "$body" = "503 {\"ok\":false,\"git_sha\":\"${commit}\"}" ] || {
  docker logs "$name" >&2 || true
  fail "unexpected health answer: ${body:-none}"
}
echo "ok - health names the commit"

docker stop -t 20 "$name" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$name")" = "0" ] || fail "did not stop cleanly when asked"
echo "ok - stops cleanly"
