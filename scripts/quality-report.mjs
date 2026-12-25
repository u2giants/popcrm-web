// Advisory code-quality numbers for one build (issue #114): test coverage,
// functions over complexity 20, lint warnings and unused exports.
//
// Writes Markdown to the GitHub workflow summary, and to the screen. It never
// judges the numbers: reports must not stop a release (owner ruling
// 2026-10-30). It exits 1 only when a number could not be measured, or a test
// failed while measuring, and the job that runs it is allowed to fail.
import { spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { ESLint } from 'eslint'

const COMPLEXITY_LIMIT = 20
const COVERAGE_FILE = 'coverage/coverage-summary.json'

// What this script measured on 2026-12-24, when the report was added, so every
// build shows whether things are getting better or worse.
const START = {
  coverage: { app: [71.5, 56.6], jobs: [84.0, 69.1] },
  complexity: 29,
  lint: 0,
  unused: 23,
}

const root = process.cwd()
const relative = (file) => path.relative(root, file).replaceAll('\\', '/')
const problems = []

// Runs a tool from node_modules without a shell.
function runTool(entry, args, options) {
  return spawnSync(process.execPath, [entry, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  })
}

function details(title, lines) {
  if (lines.length === 0) return ''
  return `\n<details><summary>${title}</summary>\n\n${lines.join('\n')}\n\n</details>\n`
}

// One failed measurement must not hide the others.
async function section(title, measure) {
  try {
    return `### ${title}\n\n${await measure()}`
  } catch (error) {
    problems.push(title)
    return `### ${title}\n\n⚠️ Not measured: ${error.message}\n`
  }
}

function coverage() {
  // An old file must never be reported as this build's result.
  rmSync(COVERAGE_FILE, { force: true })
  const run = runTool('node_modules/vitest/vitest.mjs', ['run', '--coverage'], {
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const files = Object.entries(JSON.parse(readFileSync(COVERAGE_FILE, 'utf8')))
    .filter(([file]) => file !== 'total')
    .map(([file, data]) => ({ file: relative(file), ...data }))

  const share = (group, kind) => {
    const total = group.reduce((sum, file) => sum + file[kind].total, 0)
    const covered = group.reduce((sum, file) => sum + file[kind].covered, 0)
    if (total === 0) throw new Error('no files were measured')
    return ((100 * covered) / total).toFixed(1)
  }
  const row = (label, group, [startLines, startBranches]) =>
    `| ${label} | ${share(group, 'lines')}% | ${startLines.toFixed(1)}% | ${share(group, 'branches')}% | ${startBranches.toFixed(1)}% |`

  const app = files.filter(({ file }) => file.startsWith('src/'))
  const jobs = files.filter(({ file }) => !file.startsWith('src/'))
  const untested = files
    .filter(({ lines }) => lines.total > 0 && lines.covered === 0)
    .sort((a, b) => b.lines.total - a.lines.total)

  let failed = ''
  if (run.status !== 0) {
    problems.push('Tests')
    failed = '⚠️ The test run failed, so these numbers may be wrong.\n\n'
  }
  return `${failed}| | Lines | Lines at start | Branches | Branches at start |
|---|---|---|---|---|
${row('App (`src`)', app, START.coverage.app)}
${row('Background jobs and shared rules (`workers`, `shared`)', jobs, START.coverage.jobs)}
${details(
  `${untested.length} files no test runs`,
  untested.map(({ file, lines }) => `- \`${file}\` (${lines.total} lines)`),
)}`
}

// The normal lint rules plus the complexity rule, in one pass for both sections.
let lintRun
async function lint() {
  const eslint = new ESLint({
    overrideConfig: { rules: { complexity: ['warn', COMPLEXITY_LIMIT] } },
  })
  const results = await eslint.lintFiles(['.'])
  return results.flatMap(({ filePath, messages }) =>
    messages.map((message) => ({ file: relative(filePath), ...message })),
  )
}
const lintMessages = () => (lintRun ??= lint())

async function complexity() {
  const found = (await lintMessages())
    .filter(({ ruleId }) => ruleId === 'complexity')
    .map(({ file, line, message }) => {
      const [, name, score] = /^(.*) has a complexity of (\d+)/.exec(message)
      return { file, line, name, score: Number(score) }
    })
    .sort((a, b) => b.score - a.score)
  const highest = found.length > 0 ? ` Highest: ${found[0].score}.` : ''
  return `**${found.length}** (${START.complexity} at start).${highest}
${details(
  'Show functions',
  found.map(({ file, line, name, score }) => `- ${score}: \`${file}:${line}\` ${name}`),
)}`
}

async function lintWarnings() {
  const found = (await lintMessages()).filter(({ ruleId }) => ruleId !== 'complexity')
  return `**${found.length}** (${START.lint} at start).
${details(
  'Show warnings',
  found.map(({ file, line, ruleId, message }) => `- \`${file}:${line}\` ${ruleId}: ${message.split('\n')[0]}`),
)}`
}

function unused() {
  const run = runTool('node_modules/knip/bin/knip.js', [
    '--reporter',
    'json',
    '--no-exit-code',
    '--no-config-hints',
  ])
  if (run.status !== 0) throw new Error(`the unused-code tool stopped with code ${run.status}`)
  const { issues } = JSON.parse(run.stdout)
  const exported = issues.flatMap(({ file, exports = [], types = [] }) =>
    [...exports, ...types].map(({ name, line }) => `- \`${file}:${line}\` ${name}`),
  )
  const other = issues.flatMap(({ files = [], dependencies = [], devDependencies = [] }) => [
    ...files.map(({ name }) => `- File \`${name}\``),
    ...[...dependencies, ...devDependencies].map(({ name }) => `- Package \`${name}\``),
  ])
  return `**${exported.length}** (${START.unused} at start). Exported, but no other file uses them.
${details('Show exports', exported)}${details(`${other.length} unused files and packages`, other)}`
}

const report = [
  '## Code quality report\n\nFor information only. Nothing here can stop a release.\n',
  await section('Test coverage', coverage),
  await section(`Functions over complexity ${COMPLEXITY_LIMIT}`, complexity),
  await section('Lint warnings', lintWarnings),
  await section('Unused exports', unused),
].join('\n')

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
console.log(report)

if (problems.length > 0) {
  console.error(`Quality report incomplete: ${problems.join(', ')}`)
  process.exitCode = 1
}
