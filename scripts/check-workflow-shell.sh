#!/usr/bin/env bash
# Validate every multi-line `run:` block in .github/workflows/*.yml with `bash -n`.
#
# Why this exists: deploy.yml carried seven orphaned lines (an `exit 0`, an
# unmatched `fi`, an unmatched `done`) left over from a deleted loop. Nothing
# caught it, because bash parses lazily and the step's success path exits long
# before reaching them, so the syntax error only existed on a path nobody hit.
#
# Run locally before touching a workflow:  scripts/check-workflow-shell.sh
#
# Scope, deliberately narrow: it handles `run: |` literal blocks, which is every
# multi-line shell block this repo has. Folded (`run: >`) and chomped (`|-`,
# `|+`) forms are NOT extracted, so adding one would silently go unchecked. The
# zero-block guard below is what turns that from a silent gap into a failure:
# if the extractor ever stops matching, CI goes red instead of passing vacuously.
set -euo pipefail

cd "$(dirname "$0")/.."

# One private folder per run: with shared names, two runs at once read each
# other's files. Passed as an argument so Git Bash gives Windows Python a path it
# can open.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

python3 - "$work" <<'PY' > "$work/blocks.txt"
import glob
import re
import sys

work = sys.argv[1]
blocks = []
for path in sorted(glob.glob('.github/workflows/*.yml')):
    lines = open(path).read().split('\n')
    i = 0
    while i < len(lines):
        if not re.match(r'^\s*-?\s*run:\s*\|\s*$', lines[i]):
            i += 1
            continue
        start = i + 1
        indent = None
        body = []
        j = start
        while j < len(lines):
            line = lines[j]
            if line.strip() == '':
                body.append('')
                j += 1
                continue
            width = len(line) - len(line.lstrip())
            if indent is None:
                indent = width
            if width < indent:
                break
            body.append(line[indent:])
            j += 1
        blocks.append((path, start + 1, '\n'.join(body)))
        i = j

for n, (path, line, body) in enumerate(blocks):
    name = f'{work}/block-{n}.sh'
    open(name, 'w').write(body)
    print(f'{name}\t{path}:{line}')
PY

if [ ! -s "$work/blocks.txt" ]; then
  echo "FAIL: extracted zero shell blocks — the extractor is broken, not the workflows" >&2
  exit 1
fi

status=0
count=0
while IFS=$'\t' read -r file origin; do
  count=$((count + 1))
  if ! bash -n "$file" 2>"$work/error"; then
    echo "FAIL $origin"
    sed 's/^/      /' "$work/error"
    status=1
  fi
done < "$work/blocks.txt"

if [ "$status" -eq 0 ]; then
  echo "OK: $count workflow shell blocks parse cleanly"
fi
exit "$status"
