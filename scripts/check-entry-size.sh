#!/usr/bin/env bash
# The first download stays small and free of the charting library (issue #149).
#
# A normal import of a chart component from src/main.tsx, or from anything it
# loads up front, puts recharts in the first download of every page. Run after
# `npm run build`.
# Usage: scripts/check-entry-size.sh [build folder, default: dist]
set -euo pipefail

dist="${1:-$(dirname "$0")/../dist}"
limit=450000 # bytes, uncompressed; the file was about 345,000 when this was added
html="$dist/index.html"

if [ ! -f "$html" ]; then
  echo "FAIL: $html not found. Run npm run build first" >&2
  exit 1
fi

entry="$(sed -nE 's/.*<script[^>]* src="\/(assets\/[^"]+\.js)".*/\1/p' "$html")"
if [ -z "$entry" ] || [ ! -f "$dist/$entry" ]; then
  echo "FAIL: could not find the one main file named in $html (got: '$entry')" >&2
  exit 1
fi

status=0
size="$(wc -c < "$dist/$entry" | tr -d ' ')"
if [ "$size" -gt "$limit" ]; then
  echo "FAIL: $entry is $size bytes, over the limit of $limit" >&2
  status=1
fi

# The main file plus the files index.html preloads: all of it is the first download.
while IFS= read -r file; do
  if grep -q recharts "$dist/$file"; then
    echo "FAIL: $file contains recharts, so every page downloads the charts first" >&2
    status=1
  fi
done < <(grep -oE 'assets/[^"]+\.js' "$html")

# If no file at all mentions recharts, the word no longer marks the library and
# the check above would pass without looking at anything.
if ! grep -q recharts "$dist"/assets/*.js; then
  echo "FAIL: no built file contains 'recharts'. Update the marker in this script" >&2
  status=1
fi

if [ "$status" -eq 0 ]; then
  echo "OK: $entry is $size bytes (limit $limit) and the first download has no charts"
fi
exit "$status"
