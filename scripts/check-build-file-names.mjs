#!/usr/bin/env node
// file names do not depend on the commit number (issue #121)
//
// Builds the app twice, side by side, with different commit numbers and dates,
// and fails if any file name in dist/assets differs. A name that moves with the
// commit makes every browser download that file again after each release.
// Usage: node scripts/check-build-file-names.mjs
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const work = await mkdtemp(path.join(tmpdir(), 'crm-file-names-'))

function build(outDir, commit, date) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [viteBin, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'],
      { cwd: root, env: { ...process.env, COMMIT_HASH: commit, COMMIT_DATE: date }, stdio: 'inherit' },
    )
    child.on('error', reject)
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`build for ${commit} exited with ${code}`)),
    )
  })
}

try {
  const builds = [
    { dir: path.join(work, 'a'), commit: 'aaaaaaa', date: '2026-01-01T00:00:00Z' },
    { dir: path.join(work, 'b'), commit: 'bbbbbbb', date: '2026-02-02T00:00:00Z' },
  ]
  // allSettled: never clean up while the other build is still writing.
  const results = await Promise.allSettled(builds.map((b) => build(b.dir, b.commit, b.date)))
  const failed = results.find((r) => r.status === 'rejected')
  if (failed) throw failed.reason

  const problems = []
  for (const b of builds) {
    // Without this, a build that ignored the commit number would pass unnoticed.
    const html = await readFile(path.join(b.dir, 'index.html'), 'utf8')
    if (!html.includes(b.commit) || !html.includes(b.date)) {
      problems.push(`index.html does not carry commit ${b.commit} and its date`)
    }
  }

  const [a, b] = await Promise.all(builds.map((x) => readdir(path.join(x.dir, 'assets'))))
  if (a.length === 0) problems.push('the build produced no files in assets')
  const moved = a.filter((name) => !b.includes(name))
  if (moved.length > 0 || a.length !== b.length) {
    problems.push(
      `${moved.length} of ${a.length} file names change with the commit number:\n  ${moved.join('\n  ')}`,
    )
  }

  if (problems.length > 0) {
    console.error(`FAIL: ${problems.join('\nFAIL: ')}`)
    process.exitCode = 1
  } else {
    console.log(`PASS: all ${a.length} file names are the same for two different commit numbers`)
  }
} finally {
  await rm(work, { recursive: true, force: true })
}
