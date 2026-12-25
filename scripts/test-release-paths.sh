#!/usr/bin/env bash
# Fail if copied shared-db files could start a release or enter the image (#101).
set -euo pipefail
cd "$(dirname "$0")/.."

# Only entries inside the paths-ignore list count, not comments or other lists.
if ! awk '
  { sub(/\r$/, "") }
  /^ *paths-ignore:/ { inside = 1; next }
  inside && /^ *#/ { next }
  inside && !/^ *- / { inside = 0 }
  inside && /^ *- .shared-db\/\*\*. *$/ { found = 1 }
  END { exit !found }
' .github/workflows/deploy.yml; then
  echo "FAIL: 'shared-db/**' is missing from paths-ignore in deploy.yml" >&2
  exit 1
fi

if ! tr -d '\r' < .dockerignore | grep -qx 'shared-db'; then
  echo "FAIL: 'shared-db' is missing from .dockerignore" >&2
  exit 1
fi

echo "OK: copied shared-db files neither start a release nor enter the image"
