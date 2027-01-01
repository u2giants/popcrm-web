---
summary: CRM worker entrypoint, released image, Ansible services, timers, settings, logs, and Fireflies webhook.
kind: ops
status: current
read-when: changing, running, or debugging host workers or the Fireflies webhook
---
# POP CRM Host Workers

This directory owns the current CRM host-side worker runtime for the shared
Supabase backend. No retired backend is required by these workers.

Runtime:

- Worker entrypoint: `workers/crm-worker-supabase.mjs`
- Scheduled jobs: `/usr/local/bin/popcrm-worker-job` runs each job from the
  released `ghcr.io/u2giants/popcrm-worker` image running in the Coolify app
  `popcrm-worker`
- Service units and launcher: [`u2giants/ansible` role `popcrm_worker_jobs`](https://github.com/u2giants/ansible/tree/main/roles/popcrm_worker_jobs)
- Timer units: `systemd/popcrm-*.timer` in [this repo](../systemd/README.md)
- Secrets: mode-600 `/home/ai/.crm-worker.env`
- 1Password item: `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`

## Worker modules

- `crm-worker-supabase.mjs` validates configuration and dispatches the selected command. `runtime.mjs` creates its context with Supabase clients, settings, reference caches, and AI state.
- `jobs/` contains Outlook ingest, reroute, contact sync, summaries, and ignore-rule application. `routing/` handles email routing and reference lookups.
- `fireflies.mjs` handles meeting imports and saved deliveries. `server.mjs` owns HTTP routes and graceful shutdown. `chat.mjs` handles Opportunity Chat, and `ai/` handles model selection and completion.

Commands:

- `npm run crm:outlook-ingest`
- `npm run crm:reroute`
- `npm run crm:contact-sync`
- `npm run crm:summarize`
- `npm run crm:apply-ignore-rules`
- `npm run crm:fireflies-server`

The CLI module is import-safe: importing it for tests or reuse does not read the
worker environment file, validate runtime secrets, create a Supabase service
client, dispatch a command, or bind a port. The CLI initializes the runtime when it runs a command. Module tests create a
runtime explicitly and supply their own clients. The current no-command
smoke result remains the required Supabase configuration error because runtime
configuration is intentionally validated before command dispatch.

Configuration is validated per command before runtime clients are created or a
network port is opened. `fireflies-server` requires non-blank
`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `FIREFLIES_API_KEY`,
`FIREFLIES_WEBHOOK_SECRET`, and `OPENROUTER_API_KEY`. It exits non-zero instead
of listening if any are missing.

Supabase keys (issue #127), read in one place, `resolveSupabaseKeys`:

- `SUPABASE_SECRET_KEY` is required and holds this app's own secret key.
- `SUPABASE_PUBLISHABLE_KEY` identifies the app when Opportunity Chat acts for a
  signed-in person. Set it wherever `fireflies-server` runs. When it is blank,
  the server key is used, as before.
- A browser key in a server setting, or a server key in the publishable one,
  stops the command. The error names the setting, never the value.

Fireflies Webhooks V2 is the recommended production sender. Configure only its
`meeting.transcribed` event and point it at
`https://crm-fireflies.designflow.app/s/fireflies-webhook`; subscribing to
`meeting.summarized` as well would deliver the same meeting twice. V2 sends
`event`, `meeting_id`, and `timestamp`. The worker also accepts the legacy V1
`meetingId` / `eventType` shape during migration. Other V2 events receive a
successful acknowledgement but are deliberately not ingested.

The webhook accepts only a SHA-256 HMAC in `x-hub-signature`, encoded as V2's
`sha256=<64 hex characters>` form or the legacy integration's plain
64-character hex form. Missing secrets, missing headers, malformed digests,
and mismatches are rejected.

After signature and payload validation, the endpoint returns `202 Accepted`
before transcript retrieval, routing, and database writes begin. Processing
continues in the always-on worker and logs failures without holding Fireflies'
delivery request open, satisfying V2's 10-second acknowledgement requirement.

A failure after the 202 is parked (raw payload, attempts, last_error) in the
worker-private `crm.fireflies_retry` table and retried by a bounded drain at
the start of every timer command (`outlook-ingest`, `reroute`, `contact-sync`,
`summarize`, `apply-ignore-rules`); still-failing meetings stay parked with
`attempts + 1`. Each run tries at most ten, the longest untried first. A meeting
waits 10 minutes before its first retry, then 5, 10, 20 and 30 minutes after
each failed one, never longer, and is never given up. From 20 failed retries on,
every run logs `fireflies_retry_keeps_failing` at error level with the meeting
ids. Transcript ids are unique (`crm_meeting_note_fireflies_transcript_uidx`,
shared-db `20261223010103`) and the note write is an upsert with
on-conflict-do-nothing, so a redelivered or concurrently processed transcript
lands exactly one meeting note. Participant entries the worker's address
parser cannot reproduce verbatim are skipped, never fatal.

To import one meeting that never arrived:
`node workers/crm-worker-supabase.mjs fireflies-import <Fireflies meeting id>`.
It fetches the meeting from Fireflies and is safe to repeat.

When stopped, `fireflies-server` takes no new requests and finishes the meetings
it has already accepted, for at most 20 seconds. The host's stop limit must be
longer than that. A meeting it could not finish stays saved for a timer run.

`GET /health` and each command's first log line name the commit the image was
built from (`unknown` when run straight from a checkout).

Every log line is one JSON object with `level`, `job`, `event` and counts, written
by `log` in `workers/lib/log.mjs` to standard output (issue #138). ESLint refuses
`console` in any other worker file. Summary lines also carry a readable `message`,
for example `reroute: 40 messages evaluated, 2 improved, 0 changed underneath`.
Never log an address, a subject or a name: use record ids, counts or the domain,
and pass an error through `errorFields`, which cleans its text with the rules in
`shared/crm-rules/error-report.mjs`. An Outlook line names a mailbox by its place
in `OUTLOOK_MAILBOXES`. A failed run ends with a `job_failed` line and exit code 1.

When a summary batch fails, expires or is cancelled, `summarize` logs
`summary_batch_failed` with the reason and exits 1. It sends the work again only
from 30 minutes after the failure, one batch at a time. Exhausted direct AI credit
is not a failure: the run ends normally and its `summarize-batch` line carries
`waitingReason`.

The Opportunity Chat and Fireflies routes stop buffering at a configurable raw-byte ceiling:

- Opportunity Chat: `OPPORTUNITY_CHAT_MAX_BODY_BYTES` (default `65536`)
- Fireflies: `FIREFLIES_MAX_BODY_BYTES` (default `1048576`)

The overrides must be positive integers or `fireflies-server` refuses to start.
One byte over the applicable limit returns HTTP 413 `payload_too_large`;
malformed JSON returns HTTP 400 `invalid_json`. Rejected requests do not reach
CRM reads, Fireflies processing, or paid AI calls. Fireflies HMAC verification
runs over the exact raw bytes before JSON parsing.

`POST /s/client-error` receives failure reports from the website (issue #138). It
needs a signed-in person with CRM access, takes at most 8 KB and 60 reports a
minute per person, and checks at most five sign-ins at once so a flood cannot
slow the webhook. It answers 204 and writes one JSON log line with
`"event":"client_error"`. The person comes from the verified sign-in, never from
the report. The text is cleaned again with `shared/crm-rules/error-report.mjs`,
the same rules the website uses. Refused reports are not logged.

`GET /health` performs a bounded read of the active CRM email workload.
It returns HTTP 200 only when Supabase is reachable, the expected table exists,
and at least one configuration row is present; otherwise it returns HTTP 503.

Focused worker tests run as part of `npm test`. Injectable boundaries for
service authentication, HTTP body reads, Fireflies signatures, upstream fetch,
Graph cursor storage, and current time live in `workers/lib/worker-foundation.mjs`.

Which customer a sender belongs to is decided by `customerOwnsDomain` in
`shared/crm-rules/domains.mjs`, the same rule the website uses: equal to, or a
subdomain of, the customer's domain or an alias. The worker needs that folder
beside `workers/` in the released image.

Subject ignore rules have one matcher, `matchingSubjectRule`, used both when an
email arrives (`routeEmail`) and by the `apply-ignore-rules` sweep. Patterns are
trimmed and lower-cased, reply and forward prefixes are ignored, and a blank
pattern never matches. Customer lists and ignore rules are read in full with
`fetchAllRows`, never with a large `.limit()`.

Sales-order and PO numbers are read from a message by `extractOrderNumbers` in
`workers/lib/order-patterns.mjs`: the built-in patterns plus the customer's own
`core.customer.so_patterns`, one per line, `#` for a comment. A customer pattern
that is invalid or over a limit in that file is skipped, and the message continues
with the others. Each skip writes a warning whose event starts with
`order_pattern_`, with the customer id and the line number of the pattern.

Reroute uses the paid AI fallback only when `CRM_REROUTE_AI` is `true` in the
worker environment; it is off otherwise.

An email's text files it only when the sender is staff or known to that customer;
otherwise the match is saved as a suggestion for a person. See
[quirks](../docs/quirks.md#email-text-files-a-message-only-for-a-known-sender-2026-12-31).

Reroute and the ignore-rule sweep leave rows with `routing_method` of `MANUAL`
untouched. Each write is a compare-and-set on the routing status, method and
company that were read. A zero-row write means the row
changed mid-run; the sweep counts it as `changed underneath` in its final log
line rather than overwriting it or erroring.
The ignore-rule sweep reads only `UNROUTED` email with no customer, so a rule never
skips an email that already has one (#136).

Outlook ingestion uses Microsoft Graph mail delta synchronization, not a
newest-message window. The first request must not carry `$top`: for mail delta
it limits the whole walk, so the rest of the inbox would never arrive (#257).
The page size goes in the `Prefer` header.
The first run follows every page to a final delta link,
and after every completed page it checkpoints the continuation link through the
same `crm.save_worker_delta_cursor(...)` compare-and-swap used for the final
delta link. A run killed mid-walk (the systemd unit caps it at 10 minutes)
therefore resumes at the next unread page instead of restarting the whole
backlog from the pre-walk cursor. The saves use the loaded version as a
compare-and-swap ticket and happen only after every message on the completed
pages has been handled. Later runs resume from the durable cursor stored
through `crm.load_worker_delta_cursor(...)`. Duplicate Outlook IDs remain
harmless (message inserts are keyed on the Graph message id, so replaying a
checkpointed page is safe). A message that comes back under a new Outlook id is
recognised by its mailbox and permanent internet message id (#143): its record
takes the new id and keeps its customer, program and routing. The same message
in two mailboxes stays two records, and a message without a permanent id is
still stored. The saved link keeps the field list it was created with, so a
change to that list needs a higher `OUTLOOK_CURSOR_VERSION`, which rereads each
inbox once. Deleted-message tombstones require no local delete,
and failures leave the old cursor in place for a safe replay. Continuation
links must use HTTPS on exactly `graph.microsoft.com` and are never logged.

A message that keeps failing is quarantined instead of blocking its mailbox
forever. Every failure is counted in a durable state file
with `attempts` and `quarantined` maps keyed by Graph message id. In the
container, `OUTLOOK_QUARANTINE_FILE` is `/state/outlook-quarantine.json`.
The launcher mounts the host's `/home/ai/.crm-worker-state` directory at
`/state`, so the file lives at `/home/ai/.crm-worker-state/outlook-quarantine.json`
on the host. A failing message aborts the
run on its first two attempts — the cursor stays put and the next run retries
it — and on its third failure it is recorded there (message id, mailbox, error
text), loudly logged, counted as `quarantined` in the final run line, and
skipped so the cursor advances and the mailbox keeps flowing. To replay a
quarantined message: fix the underlying cause, delete its entry from the
`quarantined` map in the state file (or remove the whole file), and let a
full-inbox delta rebuild re-ingest it — Graph cursors expire on their own and
`OUTLOOK_DELTA_EXPIRED_RESYNC_MAX` bounds the automatic rebuild. When the
replayed message succeeds, its quarantine entry clears itself; if it still
fails, it is re-quarantined immediately because the attempt count is kept. A
missing state file is a normal first run; an unreadable one fails the run
loudly rather than forgetting quarantine history.

An expired Graph cursor produces a loud warning and permits one full inbox
delta rebuild by default. `OUTLOOK_DELTA_EXPIRED_RESYNC_MAX` may set the bounded
allowance from `0` through `3`; exhaustion fails the command instead of silently
falling back to a recent-message window. HTTP 429 remains covered by the shared
bounded retry policy.

Microsoft Graph and Fireflies read operations use real aborting network
deadlines plus at most three attempts for timeouts, network resets, HTTP
408/429, and selected 5xx replies. Retry delays use capped exponential backoff
with jitter. OpenRouter calls use a hard deadline but no automatic retry, which
avoids sending a paid AI request twice. Defaults and optional overrides are
documented in `docs/configuration.md`; invalid values fail startup. Exhausted
attempts report only the operation, attempt count, and safe HTTP status, never
tokens, request bodies, or upstream response bodies.

Ansible's one-shot service units set the
[time ceilings for the scheduled jobs](../docs/deployment.md#host-workers).
Changes to installed units take effect after authorized installation and
`systemctl daemon-reload`.

Opportunity Chat verifies the bearer token with Supabase Auth, then resolves
`api.current_user_profile()` in that user's JWT context. Only an active profile
with unrevoked CRM access or the administrator role may reach service-role CRM
reads. Missing or invalid tokens return 401; authenticated users without access
return 403. Denial logs contain only the status and Auth user ID, never JWTs,
questions, email content, or CRM records.

The worker records unknown email domains with
`crm.record_ingested_domain(...)`. It must not insert random email domains into
`core.customer`. There is no promotion path: `crm.promote_ingested_domain(...)`
was dropped by shared-db migration `20260629034600`, and ingested domains never
become customers. Customers are created only through the curated customer path.
