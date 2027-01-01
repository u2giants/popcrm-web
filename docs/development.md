---
summary: Local setup and checks: npm scripts, lint (zero warnings), tests, typecheck, the /__charts dev probe, worktree lint workaround, doc-update habits.
kind: ops
status: current
read-when: setting up locally, running tests/lint/build, or changing dev tooling
---
# Development — popcrm-web

## Setup

```bash
npm install
npm run dev
```

## Checks

```bash
npm run build
npm run lint
npm test
./scripts/check-workflow-shell.sh
```

Lint should pass cleanly; do not add new warnings in changed code. All four run
in CI from `.github/workflows/checks.yml`: on every pull request that changes
code, and again before any release image is built. On a pull request the result is
advisory and never blocks merging; before a release a failure stops it. See
`docs/deployment.md`.

`npm run build` also checks the types of the background jobs
(`tsconfig.workers.json`). They stay JavaScript; types come from JSDoc comments.
A function in `workers/lib/` that returns an object must describe it with
`@returns`: without that, TypeScript accepts any field name on it, misspelled or
not. Full strict mode is off because it reports several hundred missing
descriptions. Test files are not covered.

### Coverage and the quality report

```bash
npm run test:coverage    # tests plus coverage; open coverage/index.html for detail
npm run report:quality   # the full report CI writes: about 30 seconds
```

The `quality-report` job in `deploy.yml` writes the same report to the summary
page of every build: coverage for the app and the background jobs, functions
over complexity 20, lint warnings, and unused exports, each beside its value
when the report was added. It is information only. It must never stop a release
(owner ruling 2026-10-30), so do not add it to any `needs:` list or set a
minimum. A red `quality-report` means a number could not be measured or a test
failed while measuring; the release carries on.

- Coverage leaves out tests, generated types and `src/components/ui`. Files no
  test loads count as 0%.
- `knip.json` sets what the unused-code check reads. It leaves out `shared-db/`.
  Keep `tailwindcss`, `tw-animate-css`, and `@fontsource-variable/geist`: the
  stylesheet loads them, so they are listed there as in
  use. An unused export may still be used inside its own file.
- `@vitest/coverage-v8` must stay at exactly the installed `vitest` version;
  upgrade the two together.

Tests default to the Node environment. Anything that needs a DOM opts in per
file with a `@vitest-environment happy-dom` docblock; `src/auth/auth.test.tsx`
is the example. happy-dom rather than jsdom on purpose: jsdom 30 needs Node 22
APIs, and this repo builds and deploys on Node 20.

No test may contact a live address. `src/test/noNetwork.ts` runs before every
test file: a `fetch` or any other connection to another computer is refused, and
the test that tried it fails with the address. `vitest.config.ts` also stops the
simulated browser from loading `<iframe>` addresses. Fake the call in the test;
a server the test starts on `127.0.0.1` still works.

## Local Backend

By default, the app talks to the shared Supabase project at
`https://qsllyeztdwjgirsysgai.supabase.co`.

Create `.env` with the frontend Supabase config:

```bash
VITE_SUPABASE_URL=https://qsllyeztdwjgirsysgai.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key>
# Optional: publishable logo.dev key for customer logos.
VITE_LOGODEV_TOKEN=pk_xxxxxxxxxxxxxxxx
```

The Supabase publishable key is public client configuration.

### Refresh generated database types

Install the Supabase CLI and run `npm run types:db` with
`SUPABASE_ACCESS_TOKEN` supplied in the process environment from the
`Supabase CLI Personal Access Token` item in the 1Password `vibe_coding` vault
(field `SUPABASE_ACCESS_TOKEN`). Keep the token out of local env files and logs.

This reads the production schema and refreshes `src/lib/database.types.ts`
after generation succeeds. Run `npm run build` against the refreshed file
before committing it so renamed or removed columns surface as compiler errors.

## Live Browser Verification

A dedicated live test login exists for Codex/AI browser checks on
`https://crm.designflow.app`. The 1Password item is
`POP CRM live test login - Codex` in the `vibe_coding` vault. Use it when a UI
issue must be verified against the deployed app and real Supabase data; do not
copy the password into docs, commits, or logs.

For local reproduction against the real backend, run Vite with the public
Supabase URL and publishable key, then log in with the test account:

```bash
export VITE_SUPABASE_URL=https://qsllyeztdwjgirsysgai.supabase.co
export VITE_SUPABASE_PUBLISHABLE_KEY="$(op read 'op://vibe_coding/3hhxwrljnaq2tykxi7hplq5ryi/SUPABASE_PUBLISHABLE_KEY')"
npm run dev -- --host 0.0.0.0
```

When debugging visual overflow, verify with browser measurements in addition to
screenshots. For example, compare the affected scroll container's `clientWidth`
and `scrollWidth`; on 2026-06-30 the live Data Admin table at `#61615cd`
measured `704 / 1234` (overflow), while the local fixed source measured
`1304 / 1304` with the same data.

### Browser checks after a release

`e2e/live.spec.ts` opens the preview in a real browser: the sign-in page appears,
Overview shows numbers, search opens a customer, and Email Routing shows rows.
`.github/workflows/browser-checks.yml` runs it after every release, and by hand
from the Actions page. It is information only (owner ruling 2026-10-30): it starts
after the release has ended, so it can neither stop nor delay one.

- It changes nothing. The browser stops every request that could write; a new
  read-only database function must be added to `READ_ONLY_FUNCTIONS` in that file.
- The run log is public and preview shows live data, so a failure names only the
  step. Never add a screenshot, trace or page text to the log or the run.
- The login is the item above, copied to the GitHub environment `browser-checks`,
  which only `main` may use. If its password changes, update both.
- To run it on your computer, set `E2E_EMAIL` and `E2E_PASSWORD` in the process
  and run `npm run test:live`. It needs Google Chrome.

## Dependencies and advisories

Checked 2026-12-26 (#97). `npm audit` and `npm audit --omit=dev` both report **0
vulnerabilities**, so there is no documented residual advisory to review. Re-run
both at the start of any dependency session; advisories are time-sensitive.

- **Never run `npm audit fix --force`.** It downgrades ExcelJS to 1.7.0.
- **`overrides` in `package.json` replaces two packages inside ExcelJS**
  (`unzipper`, `uuid`), because ExcelJS 4.4.0 is its last release and asks for old
  ones. This corrects the installed list only. The website uses ExcelJS's own
  ready-made browser file, which has no `unzipper` and carries its own copy of
  `uuid` 8, used only for random ids (`v4`), which the advisory does not cover.
- **Weekly update proposals** come from `.github/dependabot.yml`, for npm packages
  and GitHub Actions. They never merge by themselves, and a merge releases the site.

What the pass of 2026-08-13 changed, and why it matters if you touch these again:

- **Recharts is on v3.** `src/components/ui/chart.tsx` was the shadcn chart
  primitive; nothing in the app imported it, and its types no longer compile
  against Recharts v3, so it was deleted rather than migrated. The charts the
  app actually renders are `ChartAreaVolume`, `ChartDonut` and `ChartHBar` under
  `src/components/app/`.
- **React Router is on 7.18.8** and **Vitest on 4.x**, both of which closed
  advisories rated high and critical respectively.

The app imports a local copy of the shadcn Tailwind stylesheet. Its source version and MIT license are in src/styles/shadcn.css.

Evidence: src/styles/shadcn.css

<!-- kb-decision {"id":"popcrm-web.shadcn-stylesheet-dependency-shadcn-stylesheet","kind":"incident","scope":"shadcn-stylesheet-dependency","authority":"application","date":"2026-12-31","status":"settled","source":"docs/development.md#dependencies-and-advisories","terms":["shadcn","Tailwind stylesheet"],"bindings":[],"includes":["The app imports a local copy of the shadcn Tailwind stylesheet. Its source version and MIT license are in src/styles/shadcn.css."],"excludes":[],"exception_to":[],"supersedes":[]} -->

### Verifying a charting-library upgrade

Run `npm run dev` and open **`http://localhost:5173/__charts`**. That path
renders `ChartAreaVolume`, `ChartDonut` and `ChartHBar` with fixture data and no
Supabase session, so an upgrade can be checked in a real browser without
credentials. It is gated on `import.meta.env.DEV` and never ships. Source:
`src/dev/ChartProbe.tsx`, wired in `src/main.tsx`.

Verified this way on 2026-08-13 for the Recharts 3 upgrade, at 1440px and 390px
widths: gradient fill, dashed secondary series, axis labels, donut legend and
centre label, and zero-value bars all render, with zero console errors.

## Frontend Redesign

Before substantial UI work, read the historical design specs in [`design_handoff_popcrm_elevation/`](../design_handoff_popcrm_elevation/SCREENS.md). The implemented direction is Tailwind Plus Application UI for app patterns and shadcn charts (Recharts) for analytics, themed by the shared design tokens in `src/index.css`, while keeping the Vite/React/Supabase architecture.

For infrastructure/server decisions, also keep
[`u2giants/albert-standards/infrastructure`](https://github.com/u2giants/albert-standards/tree/main/infrastructure)
in sync with this repo's docs.
