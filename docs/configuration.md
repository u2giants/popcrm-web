---
summary: Build-time VITE_* env vars (Supabase URL and publishable key, logo.dev token), where dev and CI store them, and when albert-standards must be updated too.
kind: ops
status: current
read-when: adding or changing env vars, build args, or runtime settings
---
# Configuration — popcrm-web

Infrastructure/server ownership notes are mirrored in
[`u2giants/albert-standards/infrastructure`](https://github.com/u2giants/albert-standards/tree/main/infrastructure).
If a config change affects deployment, runtime ownership, domains, or server
operations, update that shared reference too.

## Frontend Environment

Optional:

```bash
VITE_SUPABASE_URL=https://qsllyeztdwjgirsysgai.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key>
# logo.dev publishable token for domain-derived customer logos (client-safe).
# When unset, customers show name-initials avatars instead.
VITE_LOGODEV_TOKEN=pk_xxxxxxxxxxxxxxxx
# Optional worker base URL.
VITE_CRM_WORKER_URL=
```

`src/lib/supabase.ts` requires `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY`. The app throws during startup if either is missing.
Both are public client configuration. The build and the app refuse a server key
(`sb_secret_…` or `service_role`) without printing it.

`VITE_LOGODEV_TOKEN` is read by `src/components/app/CustomerLogo.tsx`. It is a
**publishable** logo.dev key (safe to ship in client JS). Customer logos are
fetched from `img.logo.dev` keyed on each retailer's `domain`, with a graceful
fallback to the initials avatar when there is no domain, no token, or the image
fails to load. In production it is supplied via the GitHub Actions secret
`LOGODEV_TOKEN`, passed as a Docker build-arg in `.github/workflows/deploy.yml`.
The 1Password source of truth is
`op://vibe_coding/logo.dev publishable token - popcrm-web/password`; the item
notes include rotation, verification, and future-AI guidance. Do not put the
token value itself in repo docs.

`VITE_CRM_WORKER_URL` sets the browser's base URL for Ask AI, Fireflies health
checks, and client error reports. Blank values use
`https://crm-fireflies.designflow.app`. The app trims whitespace and trailing
slashes before appending each path. For release builds, the GitHub Actions
repository variable of the same name is passed to Docker as a build argument.
The current nginx `connect-src` policy is report-only. An alternate origin can
produce a browser policy warning and must allow requests from the CRM frontend.

Because this is a static Vite app, `VITE_*` values are baked into the build. Rebuild and redeploy after changing them.

## Backend Requirements

Supabase Auth must allow the CRM frontend origins:

- `https://crm.designflow.app`
- `https://crm-dev.designflow.app`

The shared Supabase Auth project also serves PM, DAM, SG, and master-data apps. Its `site_url` is `https://crm.designflow.app`, which is expected, but every sibling frontend must pass an explicit `redirectTo` and be present in the project's `uri_allow_list`; otherwise OAuth may fall back to CRM after the provider callback. Keep at least these production/preview app origins in the allowlist:

- `https://crm.designflow.app`, `https://crm-dev.designflow.app`
- `https://pm.designflow.app`, `https://pm-dev.designflow.app`, `https://pm-ci.designflow.app`
- `https://dam.designflow.app`, `https://sg.designflow.app`
- `https://master.designflow.app`

For each app origin include the bare origin, trailing-slash origin, and `/**` wildcard form.

Supabase must expose the `api`, `crm`, `pim`, and `core` schemas through
PostgREST for the CRM views/RPCs used by the app.

Supabase Auth has the Azure (Microsoft) provider configured for staff sign-in.
The production app registration is **"POP CRM — Supabase Auth"** (callback
`https://qsllyeztdwjgirsysgai.supabase.co/auth/v1/callback`); its identifiers and
setup are recorded in `shared-db/docs/app-migration-notes/popcrm-web-production-cutover-20260621.md`.
The client secret lives only in the Supabase Auth config and Azure — never in
this repo.

Profile provisioning is automatic. A shared-db trigger
(`app.handle_new_auth_user` on `auth.users` insert, migration
`20260621162220_crm_auth_provision.sql`, current body
`20261226164808_align_crm_access_on_signup.sql`) creates `app.profile` on a
user's **first** login and grants `app.app_access('crm')` to `popcre.com`
addresses only; the owner email also receives the `administrator` role. An
administrator lets in anyone else by hand at
[admin.designflow.app/users](https://admin.designflow.app/users). Rule:
[Who gets CRM access automatically](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#who-gets-crm-access-automatically).
Migration
`20260703172500_fix_crm_auth_profile_email_link.sql` also makes that trigger
link an existing pre-seeded `app.profile` by email before inserting a new
profile, avoiding `app.profile.email` uniqueness failures for imported staff
profiles. Migration
`20260703220000_fix_crm_auth_profile_mismatched_email_relink.sql` covers the
related stale-link case where a CRM profile email is already attached to an
older Auth user with a different email. So a brand-new staff member can sign in
and immediately see CRM data without manual seeding, and an imported staff
profile can be linked or relinked on first SSO login.

The mapping still matters when debugging: the user's `auth.users.id` is linked
from `app.profile.auth_user_id`, and the profile must have `app.app_access` for
`crm`. If one user sees empty CRM lists while service-role or admin checks show
rows, verify that profile/app-access mapping first — and confirm the
auto-provision trigger is still present on `auth.users`. If Microsoft SSO
returns to the app with `error_description=Database error saving new user`, check
for a pre-seeded `app.profile.email` row with a missing `auth_user_id` or an
`auth_user_id` whose `auth.users.email` differs from the profile email, and
verify that both email-link migrations are applied in the shared Supabase
project.

Backend secrets, service-role keys, and OAuth configuration live outside this
frontend repo. The frontend must never receive or bake a Supabase service-role
key.

Do not put secrets in this repo.

## Host Worker Environment

The scheduled host workers read mode-600 `/home/ai/.crm-worker.env`; their documented
1Password item is
`POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env` in the
`vibe_coding` vault. Secret values must never be copied into this repository or
browser configuration.

All worker commands require non-blank `SUPABASE_URL` and `SUPABASE_SECRET_KEY`,
POP CRM's own secret key. The worker refuses a browser key in `SUPABASE_SECRET_KEY`.

`SUPABASE_PUBLISHABLE_KEY` is for Opportunity Chat's requests on behalf of a
signed-in person. Set it wherever `fireflies-server` runs; when blank, the server
key is used.

The always-on `fireflies-server` additionally requires:

- `FIREFLIES_WEBHOOK_SECRET` to authenticate webhook bodies;
- `FIREFLIES_API_KEY` to retrieve Fireflies transcripts; and
- `OPENROUTER_API_KEY` for the enabled Opportunity Chat endpoint (non-OpenAI models).
- `OPENAI_API_KEY` — OpenAI models (`openai/...`) call OpenAI directly by default. Set `OPENAI_ROUTE=openrouter` to send them back through OpenRouter; any other value (or unset) means direct. With no model chosen in Settings, the CRM uses `GPT_6_LUNA` (`gpt-6-luna`) at `OPENAI_REASONING_EFFORT` (default `medium`). Key source: 1Password item `ai provider api keys openai deepseek chatgpt qwen`, field `openai_popcrm`.
- Central routing (#83): OpenAI/Claude chat calls follow `core.get_ai_model_routes('popcrm')` — direct first, Straitly (`STRAITLY_API_KEY`, 1Password `straitly ai api endpoint API keys` field `api key for CRM`) only on credit/quota exhaustion. `ANTHROPIC_API_KEY`: field `claude anthropic CRM API Key haiku-only`.
- `SUMMARY_MODE` — `batch` (default): opportunity summaries go through the direct provider's batch API from the `summarize` timer only, never Straitly; per-email summary refresh is off. `live`: old immediate per-call summaries.
- `SCALEDOWN_API_KEY` for the email and meeting routing fallback (ScaleDown Decisions API, model `classify-1`). Without it the fallback is skipped with a logged warning.
- `SCALEDOWN_ROUTING_MIN_CONFIDENCE` optional, default `0.93` (calibrated on live routed emails, issue #22); ScaleDown retailer picks below it are ignored.
- `fireflies-server` runs as the Coolify app `popcrm-worker` and reads its settings from Coolify, not from `/home/ai/.crm-worker.env`. A changed value takes effect when the app is redeployed. A key that the scheduled jobs also use must be changed in both places.

These requirements are checked before the HTTP server opens its listening
port. A missing or whitespace-only value therefore stops startup with a
non-zero exit instead of weakening authentication or leaving a partially
working public service.

The public worker routes also bound their JSON request bodies before
authentication, signature verification, database reads, or paid AI calls:

- `OPPORTUNITY_CHAT_MAX_BODY_BYTES` defaults to `65536` (64 KiB).
- `FIREFLIES_MAX_BODY_BYTES` defaults to `1048576` (1 MiB).

Overrides must be positive whole-byte integers. Missing values use the defaults;
zero, negative, fractional, whitespace-padded, nonnumeric, or unsafe integer
values stop `fireflies-server` before it listens. Oversized requests receive
HTTP 413 `payload_too_large`; malformed JSON receives HTTP 400 `invalid_json`.
Do not raise these limits without evidence from a legitimate rejected payload.
Fireflies authentication continues to cover the exact raw bytes received, not
a parsed or re-serialized JSON representation.

All Microsoft Graph, OpenRouter, and Fireflies API calls have hard network
deadlines. Optional worker overrides are:

- `GRAPH_FETCH_TIMEOUT_MS` defaults to `30000`.
- `OPENROUTER_FETCH_TIMEOUT_MS` defaults to `60000`.
- `SCALEDOWN_FETCH_TIMEOUT_MS` defaults to `30000`.
- `FIREFLIES_FETCH_TIMEOUT_MS` defaults to `30000`.
- `UPSTREAM_MAX_ATTEMPTS` defaults to `3` for safe transient retries.
- `UPSTREAM_RETRY_BASE_DELAY_MS` defaults to `250`.
- `UPSTREAM_RETRY_MAX_DELAY_MS` defaults to `2000` and must not be below the
  base delay.
- `OUTLOOK_DELTA_EXPIRED_RESYNC_MAX` defaults to `1` and must be a whole number
  from `0` through `3`. It limits loud full-inbox delta rebuilds after Graph
  invalidates a saved cursor. `0` disables automatic rebuild and fails the run.

Every override must be a positive whole-number count of milliseconds or
attempts. Invalid values stop the worker before it makes an upstream request.
Retries apply only to safe Graph token/message reads and Fireflies transcript
queries after timeouts, network resets, HTTP 408/429, or selected 5xx replies.
OpenRouter requests have a deadline but are never retried automatically because
resending a paid AI request could create duplicate cost or work. Failure logs
name the operation, attempt count, and safe HTTP status without response bodies,
tokens, CRM content, or Graph continuation links. Outlook's cursor is held only
in the service-role-only shared database contract; the sole local Outlook state
file is `OUTLOOK_QUARANTINE_FILE` (default
`/home/ai/.crm-worker-outlook-quarantine.json`), which records per-message
failure counts and quarantine records (message id, mailbox, error text) so a
repeatedly failing message is skipped after three attempts instead of blocking
its mailbox. It holds no credentials.

### Whose meetings go into the CRM

One row in the shared database, `public.admin_config` with key
`CRM_MEETING_IMPORT`, holds the setting. Only administrators can change it, and a
change applies to the next meeting without a release. The addresses stay out of
this public repository. The company rule behind it is in
[shared-db](https://github.com/popcre/shared-db/blob/main/docs/business-rules/email-capture-and-program-linkage.md#whose-meetings-go-into-the-crm).

| Field | Meaning |
|---|---|
| `people` | exact company addresses of the people whose meetings go in |
| `countAttended` | `false`: only meetings one of them recorded. `true`: also meetings that list one of them as a participant, which does not prove they joined |
| `importFrom` | from this moment every allowed meeting goes in; give the time zone |
| `olderMeetings` | allowed meetings from before `importFrom`: `none`, `outside` (someone from outside POP is listed) or `all` |
| `olderFrom` | how far back to look for those; not needed with `none` |

If the row is missing or any field is invalid, no meeting is imported.
Deliveries stay saved and are tried again after it is corrected.

### Fireflies webhook

Fireflies Webhooks V2 is the production integration. Configure the endpoint
`https://crm-fireflies.designflow.app/s/fireflies-webhook` for only the
`meeting.transcribed` event and set its signing secret to the same
`FIREFLIES_WEBHOOK_SECRET` stored in the named 1Password item and host
environment. The worker accepts V2's `event`, `meeting_id`, and `timestamp`
payload fields and `sha256=<hex>` signature. It temporarily retains legacy V1
payload and plain-hex signature compatibility for migration.
After signature and payload validation, it saves the delivery and returns
`202 Accepted` before transcript retrieval, routing, and the meeting write. A
save that fails or takes over 10 seconds returns `503`, which Fireflies retries;
it does not retry when no answer comes within 30 seconds
([Fireflies documentation](https://docs.fireflies.ai/graphql-api/webhooks-v2)).

As verified on 2026-07-27, `FIREFLIES_WEBHOOK_SECRET` is present in the named
1Password item, `/home/ai/.crm-worker.env`, and the Fireflies Webhooks V2
integration. The production dashboard test delivery returned HTTP 200.

The webhook settings are at https://app.fireflies.ai/integrations/api/webhook. The
dashboard's "Send Test Event" shows no result, and missing proxy log lines are not
evidence of a missing delivery: known deliveries were absent there too (2026-11-04).

ScaleDown receives whole email bodies. The pages read on 2026-11-04 state no
data-retention terms. Production uses the 1Password item
`scaledown.ai API key for testing`; no CRM-specific key exists (issue #22).

## Adding a salesperson: three separate grants

Looks like:
Adding a person to the CRM is one action.

Actually:
Three unrelated systems have to agree, and missing one fails quietly:

1. **Sign-in** — Microsoft SSO. The person must exist in the Azure tenant; no
   app-side signup exists.
2. **App access** — rows in the shared database: `app.profile` for the person,
   `app.user_role` for what they can do, and `app.app_access` granting `crm`.
   Without the `app_access` row every CRM RPC raises `crm: not authorized`,
   because they all check `app.has_app_access('crm')`. Administrators manage
   roles, app access, active/inactive status and per-department salesperson
   assignment (salespeople own departments at a customer, not whole customers)
   in Settings → People & permissions / Salesperson assignments
   (`src/features/admin/`, backed by the admin-gated `api.crm_admin_*`
   functions). The person must have signed in once before they appear there.
   Roles/apps are shared across CRM, PIM, DAM and PLM.
3. **Their mail** — `OUTLOOK_MAILBOXES` in `/home/ai/.crm-worker.env`, a
   comma-separated list read by `resolveOutlookMailboxes` (live since
   2026-08-25: `adweck@popcre.com,jsafdieh@popcre.com`). Each mailbox keeps
   its own Graph delta cursor and is ingested independently, so one failing
   mailbox neither blocks nor rewinds another. Graph also has to allow the app
   registration to read that mailbox. `OUTLOOK_MAILBOX` (singular) still works
   for the original single-mailbox setup.

Ingesting a second mailbox multiplies the routing work: every message is routed
once, so watch the reroute runtime after adding one.

`OUTLOOK_GATED=true` keeps purely internal mail out: a message is stored only if
at least one participant is outside `popcre.com`. **That switch is an interim
stand-in, not the business rule.** The settled rule is in shared-db's business
rule library, `docs/business-rules/email-capture-and-program-linkage.md`: once a
message can be linked to a program (e.g. by subject-line data), that linkage
decides capture and *overrides* the external-participant test — internal-only
mail belonging to a program is valuable and must be ingested. When that is
built, evaluate program linkage FIRST; filtering on external participants first
would discard program-linked internal mail before linkage is ever considered.
Do not read `OUTLOOK_GATED` as a decision that internal email does not belong in
the CRM.
