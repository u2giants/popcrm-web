---
summary: Real deploy path: push to main, GitHub Actions verify/build/publish to GHCR, Coolify pulls; env ownership, rollback by sha tag, SSH break-glass rules.
kind: ops
status: current
read-when: changing deploy, CI/CD, Docker, nginx, rollback, runtime environment, or GitHub security settings
---
# Deployment — popcrm-web

POP CRM is deployed through the compliant CI/CD path: **GitHub Actions builds
and publishes the image; Coolify pulls and runs it.** GitHub Actions never SSHes
into or mutates the production server.

Shared server/infrastructure standards for the designflow.app VPS live in
[`u2giants/albert-standards/infrastructure`](https://github.com/u2giants/albert-standards/tree/main/infrastructure).
When deployment topology, domains, Coolify ownership, server dependencies,
break-glass actions, or infrastructure incident runbooks change here, update that
repository as part of the same documentation pass.

## Normal release path

```text
push to main
  ↓
GitHub Actions (.github/workflows/deploy.yml)
  verify        – calls .github/workflows/checks.yml:
                   npm ci, scripts/check-workflow-shell.sh, npm run lint,
                   npm test, npm run build (tsc -b && vite build),
                   scripts/check-build-file-names.mjs
  build-and-push – Docker build (build-args: COMMIT_HASH/DATE,
                   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY,
                   VITE_LOGODEV_TOKEN, VITE_CRM_WORKER_URL),
                   push to GHCR (tags: latest, main, sha-<sha>)
  deploy         – POST Coolify deploy API, then wait for crm.designflow.app
                   to serve the exact commit that was just built
  ↓
Coolify (https://coolify.designflow.app)
  pulls ghcr.io/u2giants/popcrm-web:latest and updates the container
  ↓
crm.designflow.app  (runtime host only)
```

### Checks on pull requests

`.github/workflows/checks.yml` is the one definition of the checks. The release
calls it as `verify`, and nothing is built or published if it fails. Every pull
request runs the same file, so a mistake shows before it is merged. Pull requests
that change only the files a release ignores (listed below) skip it.

On a pull request it is **advisory**: a red check never blocks merging, and it
must not be made required (owner ruling 2026-10-30). Read the failure before
merging, because the same failure on `main` stops the release for everyone. The
run gets no secrets and a read-only token, because this repository is public.
Never pass it secrets or switch it to `pull_request_target`.

### Time limits

A running release is never cancelled by a newer push. The newest push waits until
it finishes; an older push still waiting is dropped, because the newest contains it.

Every job and every call to Coolify has a limit, so a hang fails instead of holding
the next release. The time spent waiting for a GitHub machine does not count.

| Job | Limit | Slowest of the last 50 successful releases (2026-12-24) |
|---|---|---|
| `verify` (limit set in `checks.yml`) | 15 minutes | 75 seconds |
| `quality-report` (advisory) | 5 minutes | 48 seconds |
| `build-and-push` | 20 minutes | 118 seconds |
| `deploy` | 10 minutes | 37 seconds |
| `worker-image` | 15 minutes | 56 seconds (first release, 2026-12-25) |
| `deploy-worker` | 10 minutes | 25 seconds (first release, 2026-12-25) |
| each call to Coolify | 30 seconds | not measured |

A call with no answer after 30 seconds fails the `deploy` job. If the failed step is
"Trigger Coolify deployment", Coolify already names the new image but may not be
running it. Before anyone restarts the app, run the failed job again, or, if a newer
commit has reached `main`, let that release finish instead: rerunning the old one
would put the older version back.

### When only the worker jobs fail

`worker-image` and `deploy-worker` release the background-job service `popcrm-worker`
(issue #102). The website's own jobs never wait for them, so the website is
released even when they fail, but the run is red. Whoever merged checks which job
failed:

1. If `deploy` passed, the website is live. Do not roll the website back.
2. Rerun the failed job once, unless a newer commit has reached `main`.
3. Still red after 30 minutes: revert the change that broke the worker, by pull
   request.

Coolify removes a new container that does not become healthy and keeps the old
one, so meetings and Ask AI normally keep working while the job is red. If the
new version did start but is wrong, first put the last good one back: redeploy
`popcrm-worker` in Coolify with the previous `sha-<commit>` image.

Before touching `.github/workflows/*.yml`, run the shell gate locally:

```bash
./scripts/check-workflow-shell.sh
```

It extracts every multi-line `run:` block and parses it with `bash -n`. This
exists because deploy.yml carried seven orphaned lines (an `exit 0`, an
unmatched `fi`, an unmatched `done`) from a deleted loop for months without a
single red run: bash parses lazily, so the step exited on its success path long
before reaching the broken tail. Removed 2026-08-13; the gate now runs in CI too.

Every release is traceable from: GitHub Actions run history → the `sha-<commit>`
tag in GHCR → Coolify's deployment history → the repo commit. The running build's
commit + timestamp are also shown in the app header (top bar), read from meta tags
in `index.html` so that a new commit number never renames unchanged files
(`node scripts/check-build-file-names.mjs` checks this).

To release: merge/commit to `main`. That's it. Documentation / AI-context-only
changes (`docs/**`, `**/*.md`, `.claudeignore`, `.cursorignore`, `.copilotignore`)
and automatic copies of the shared database repository (`shared-db/**`) are
path-ignored and do not trigger a build. A push that also changes any other file
still releases. `scripts/test-release-paths.sh` guards the `shared-db/**` rule.

`version.json` can therefore be older than the newest commit on `main`. That is
correct, not a failed release: compare it with the last commit that released.

## Topology (the facts an owner needs to audit / recreate)

| Item | Value |
|---|---|
| Deployment platform | Coolify `https://coolify.designflow.app` |
| Project | POP Creations CRM (`yp84tp0tmmshhcebgsd4j463`) |
| Environment | production |
| Coolify application | `popcrm-web` — uuid `a1vb55by4benmh25nd4ga8pt` |
| Second Coolify application | `popcrm-worker` — uuid `q22em1knlyspwejtaylgwnc8`, image `ghcr.io/u2giants/popcrm-worker` (private package); see [below](#the-meetings-service-popcrm-worker) |
| Server (runtime host) | localhost (`onwp0kd7w1w74w9yeotnoihp`) |
| Registry image | `ghcr.io/u2giants/popcrm-web` (public package) |
| Image tag pattern | `latest`, `main`, `sha-<commit-sha>` |
| Production domains | `crm.designflow.app`, `crm-dev.designflow.app` |
| Deploy trigger | GitHub Actions → `POST {COOLIFY_BASE_URL}/api/v1/deploy?uuid=<app>` |
| Runtime config owner | Coolify (domains, ports, restart policy, health) |
| Build-time config | `VITE_*` (baked into the static bundle — see note) |
| Rollback | redeploy a previous `sha-<sha>` image via Coolify |

## Host workers

The five scheduled jobs run in separate containers from the released
`ghcr.io/u2giants/popcrm-worker` image. For each run, the service calls
`/usr/local/bin/popcrm-worker-job`, which uses the exact image running in the
healthy Coolify app `popcrm-worker`. The
[`u2giants/ansible` role `popcrm_worker_jobs`](https://github.com/u2giants/ansible/tree/main/roles/popcrm_worker_jobs)
owns the service units and launcher. This repo owns the [timer units](../systemd/README.md).

| Scheduled job | Timer in `systemd/` | Schedule | `TimeoutStartSec` |
|---|---|---|---|
| Outlook ingest (`outlook-ingest`) | `popcrm-outlook-ingest.timer` | every 15 minutes | 10 minutes |
| Email reroute, and finding meetings that never arrived ([see below](#meetings-that-fireflies-does-not-send)) (`reroute`) | `popcrm-reroute.timer` | every 6 hours | 3 hours |
| Contact sync (`contact-sync`) | `popcrm-contact-sync.timer` | daily | 20 minutes |
| Opportunity summaries (`summarize`) | `popcrm-summarize.timer` | every 6 hours | 30 minutes |
| Ignore-rule sweep (`apply-ignore-rules`) | `popcrm-apply-ignore-rules.timer` | every 6 hours | 20 minutes |

Each scheduled one-shot unit has a `TimeoutStartSec` ceiling so a stuck network
call or process cannot occupy the service forever. The ceilings allow
substantial headroom over the read-only production observations on
2026-08-10: under one second, 3 minutes 12 seconds, 8 seconds, 1 second, and
1 second respectively. Reroute later outgrew a 30-minute ceiling when it began
reading every message; on 2026-12-24 it took 22 to 32 minutes, and the installed
unit's ceiling was confirmed as 3 hours. A timeout is a loud failed unit result and must be
investigated rather than hidden by raising the ceiling.

Installing changed unit files requires `systemctl daemon-reload`; existing
installed units do not inherit repository changes automatically. Never install,
reload, or restart production units without exact authorization.

### The meetings service, popcrm-worker

Since 12:40 PM EST on 2026-12-25 the Coolify app `popcrm-worker` (uuid
`q22em1knlyspwejtaylgwnc8`) answers at `https://crm-fireflies.designflow.app`,
for Fireflies meetings, Ask AI and browser error reports. Every release replaces
it with the image of that commit, and `/health` shows the commit in `git_sha`.

**Never start or restart `popcrm-fireflies`.** That is the old container, stopped
and kept only for switching back. If it runs, it answers at the same address with
older settings and without a version. A fix reaches the service by release. The
permission to restart it (Albert Hazan, 2026-12-24, "Q104: A") has ended.

**Settings** are in Coolify, runtime only. The five scheduled jobs read
`/home/ai/.crm-worker.env`, so a key that both use must be changed in both places.

**Health check:** Coolify must ask `127.0.0.1`, not `localhost`. In this image
`localhost` means the IPv6 address first, and the service listens on IPv4 only, so
the check is refused and Coolify removes a healthy new container. That failed the
first release on 2026-12-25.

**A release can cost one request.** Coolify starts the new container before it
stops the old one, and the old one finishes its open requests. Still, one health
request timed out after 10 seconds during a swap on 2026-12-25. If a meeting is
missing after a release, import it by its Fireflies id. Repeating an import is safe:

```bash
docker exec <popcrm-worker container> node workers/crm-worker-supabase.mjs fireflies-import <meeting id>
```

**Switching back to the old container** is a production action and needs its own
authorization:

1. Start `popcrm-fireflies` and check `/health` inside it, at `127.0.0.1`.
2. In Coolify, remove `https://crm-fireflies.designflow.app` from `popcrm-worker`,
   keep `https://crm-worker.designflow.app`, and redeploy.
3. Set `WORKER_HEALTH_URL` in the GitHub environment `worker-release` to
   `https://crm-worker.designflow.app/health`.

Saved deliveries stay in the database either way.

Secrets stay outside git in mode-600 `/home/ai/.crm-worker.env` and in
1Password item `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`.
The active workers must not reference any retired backend.

Before starting the meetings service with changed settings, confirm that they
contain non-blank `SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
`FIREFLIES_API_KEY`, `FIREFLIES_WEBHOOK_SECRET`, and `OPENROUTER_API_KEY`, `SCALEDOWN_API_KEY`
without printing their values. `fireflies-server` validates these before
binding its port and exits non-zero if any are absent. A healthy response also
proves a bounded read of the active CRM email workload returned at least one
row, so connection, schema, and unexpectedly empty workload failures
report unhealthy. It still does not prove Fireflies delivered or ingested a
recent meeting.

Production readiness check on 2026-07-27 found all required values present and
non-blank in `/home/ai/.crm-worker.env`, including
`FIREFLIES_WEBHOOK_SECRET`; the secret is also recoverable from the named
1Password item. On 2026-11-04 the Fireflies dashboard was confirmed to have a
Webhooks V2 configuration sending only `meeting.transcribed` to
`https://crm-fireflies.designflow.app/s/fireflies-webhook` with that same signing
secret. Fireflies sends only meetings owned by the connected account; the
others come in [another way](#meetings-that-fireflies-does-not-send). The worker
keeps V1 payload compatibility during the migration, but the deprecated V1
webhook is not the target configuration.

A valid `meeting.transcribed` delivery is saved in `crm.fireflies_retry` first
and only then answered `202 Accepted`; if it cannot be saved, the answer is
`503`, and Fireflies sends it again. The always-on process then stores the
meeting and removes the saved row. If it is interrupted or fails, the row stays,
and the first timer job that starts at least 10 minutes after the save tries
again. Later tries wait at most 30 minutes, and a meeting that keeps failing is
reported and never blocks another (`workers/README.md`). The worker logs nothing on success, so check CRM meeting rows: the `202`
proves the delivery was saved, not that the meeting is in the CRM.

#### Meetings that Fireflies does not send

Only some people's meetings go into the CRM
([company rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/email-capture-and-program-linkage.md#whose-meetings-go-into-the-crm)).
`workers/lib/meeting-rule.mjs` applies the rule to every meeting, however it was
found. The people and the dates are a [setting](configuration.md#whose-meetings-go-into-the-crm),
so changing them needs no release.

Each `reroute` run lists the meetings that the Fireflies key can read, compares
them with the CRM, and saves the missing allowed ones in `crm.fireflies_retry`.
The next timer jobs import them from there. An allowed meeting that is older than
a day and still missing is logged as the error `fireflies_meetings_missing`.

A meeting outside the rule is dropped and logged as `fireflies_meeting_refused`
with the reason `not_listed` or `owner_unknown`. Meetings that were already in
the CRM stay.

An allowed meeting is then judged once, on whether it adds anything to the CRM
(`workers/lib/meeting-relevance.mjs`). A recording with 120 spoken words or fewer
is left out. Otherwise the AI reads the transcript and picks one fixed kind of
meeting, and the kind decides:

| Verdict | What happens |
|---|---|
| `keep` | it is imported |
| `leave_out` | it is not imported |
| `unsure` | it is not imported, and waits under **Meetings → Unsure** for a person to say keep or leave out |

The verdict is kept in `crm.meeting_judgment`, without any meeting content, so a
judged meeting is never judged again or reported as missing. It also means that a
meeting somebody deletes from the CRM does not come back. A meeting that is not
kept is logged as `fireflies_meeting_not_kept`. If the AI fails, nothing is
imported and the delivery is tried again. The model is the one set for
`fireflies_routing_model` in Central Admin. To change which kinds go in, change
the verdict in `MEETING_KINDS`.

A meeting only about a Licensor is left out: the owner decided on December 31, 2026
that it goes in "only when a Customer, a Buyer or a Program is discussed too".
The AI therefore answers three questions on their own, and the code does not keep a
meeting on the chosen kind alone. It is `unsure` when a Licensor's contract terms or
renewal are a main subject, when it is a forecast for a Licensor or a first talk with
one, and when it is doubtful that a specific Customer, Buyer or Program is discussed.

The Unsure list is served by the worker at `/s/unsure-meetings`, because the
title, date and participants are only in Fireflies. Everybody with CRM access can
see it; the roles that may change a meeting can decide.

### GitHub Actions secrets (CI/CD only)

- `COOLIFY_BASE_URL` — `https://coolify.designflow.app`
- `COOLIFY_API_TOKEN` — Coolify API token used to trigger the deploy (deploy/read only; do not widen it)
- `COOLIFY_WRITE_TOKEN` — write-only Coolify token scoped to the popcrm-web application, used only by the immutable image-pin PATCH. 1Password `vibe_coding`: "Coolify API token - popcrm-web immutable image pin (resource scoped)", field `COOLIFY_WRITE_TOKEN`
- `COOLIFY_SERVER_UUID` — the Coolify **application** uuid (`a1vb55by4benmh25nd4ga8pt`)
- In the GitHub environment `worker-release`, which only `main` can use, never as repository secrets: `COOLIFY_WORKER_WRITE_TOKEN` (write-only, limited to `popcrm-worker`), `COOLIFY_WORKER_APP_UUID`, and the variable `WORKER_HEALTH_URL`
- `VITE_SUPABASE_URL` — Supabase project URL baked into the static bundle
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase public key baked into the static bundle
- `LOGODEV_TOKEN` — logo.dev **publishable** token, passed as the
  `VITE_LOGODEV_TOKEN` Docker build-arg (`deploy.yml` → Dockerfile) so customer
  logos bake into the bundle. **Optional**: if unset the build still succeeds and
  customers render initials avatars. Client-safe (publishable), not a real secret.

The image is pushed to GHCR with the workflow's built-in `GITHUB_TOKEN`
(`packages: write`); no registry PAT is stored. Because `popcrm-web` is a public
repo, its GHCR package is public, so Coolify pulls it anonymously. The worker's
package, `popcrm-worker`, is private; the server pulls it with its stored GHCR login.

### GitHub security settings

This repository is public, so these are on (issue #98, 2026-12-26):

| Setting | What it does |
|---|---|
| Secret scanning | Reports a known key format found in the files or the history |
| Push protection | Stops a push that contains a recognized key, before it becomes public |
| Vulnerability alerts | Reports packages with known security problems. Automatic fix pull requests stay off |
| Private vulnerability reporting | Lets an outsider report a weakness privately |
| Ruleset `protect-main-history` | Blocks deleting `main` and force-pushing to it. Nobody is exempt |

The ruleset must never require pull requests, reviews or checks. The shared-db
sync pushes straight to `main`, and so may a session. No workflow force-pushes
`main`; `doc-health.yml` force-pushes only its own branch.

- **Push protection stops your push:** take the value out of the commit. If it is
  a real secret, never bypass; a value that did reach GitHub is replaced. Allow it
  once, with a reason, only when it is public by design.
- **A secret scanning alert:** treat a real secret as compromised and replace it.
  Never write the value or where it is in an issue, commit or pull request.
- **A bad commit on `main`:** revert it with a new commit. Do not rewrite history.

Read the settings back:

```bash
gh api repos/u2giants/popcrm-web --jq .security_and_analysis
gh api -i repos/u2giants/popcrm-web/vulnerability-alerts   # 204 means on
gh api repos/u2giants/popcrm-web/private-vulnerability-reporting
gh api repos/u2giants/popcrm-web/rules/branches/main       # deletion, non_fast_forward
```

### Runtime config note (static SPA)

This is a static site, so its few `VITE_*` values are **build-time**, baked into
the bundle at `npm run build`. `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` are required by `src/lib/supabase.ts`; changing them
requires rebuilding and redeploying. This is the one documented exception to
"runtime config lives in Coolify" (CI/CD rules §19) — a static bundle has no
server-side runtime env. No service-role keys or backend secrets are baked in.

## Rollback

Preferred (CI/CD rules §6.3): in Coolify, redeploy the `popcrm-web` application
pinned to a previous immutable tag, e.g. `ghcr.io/u2giants/popcrm-web:sha-<old>`.
Do **not** roll back by hand-editing containers or running `docker run` on the host.
The meetings service rolls back the same way, as the app `popcrm-worker`.

## Verify a release

```bash
curl -fsS https://crm.designflow.app | rg -o '<title>[^<]+'      # <title>POP CRM
curl -fsS https://crm.designflow.app/assets/<current-index>.js | rg '<short-sha>'
curl -fsS https://crm-fireflies.designflow.app/health            # meetings service: git_sha is the released commit
# The header in the app shows the deployed commit + NYC time.
```

The GitHub Actions deploy job performs the same commit-aware check automatically:
it discovers the currently served `/assets/index-*.js` bundle and fails unless
that bundle contains the workflow's `GITHUB_SHA::7`. A plain HTTP 200 from the
old container is not enough for the deploy job to pass.

## Troubleshoot 502 after deploy

On 2026-06-22, a deploy succeeded and the app container was healthy, but
`crm.designflow.app` returned 502 because `coolify-proxy`/Traefik lost access to
the Docker socket and could not discover the new upstream container.

Use this order before rebuilding or rolling back:

```bash
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}' | rg 'popcrm|a1vb55by4benmh25nd4ga8pt'
docker logs --tail=100 <app-container-name>
docker exec <app-container-name> wget -qO- http://127.0.0.1/contacts | head
docker logs --tail=200 coolify-proxy | rg 'Docker daemon|providerName=docker|error'
```

If the app responds internally but proxy logs show
`Cannot connect to the Docker daemon at unix:///var/run/docker.sock`, restart the
proxy to restore Traefik route discovery:

```bash
docker restart coolify-proxy
```

## Break-glass only (NOT the normal path)

Manual Docker on the host is **emergency-only** (CI/CD rules §10). If the CI/CD
path is unavailable and production must be restored, you may run the published
image directly:

```bash
docker run -d --name popcrm-web-emergency --network coolify \
  ghcr.io/u2giants/popcrm-web:sha-<known-good>
```

Any emergency action must be followed immediately by restoring the normal
Coolify-managed deployment so the server does not become a hidden source of truth.
