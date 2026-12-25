---
summary: Incident write-ups with impact, root cause and rules added: select-all bulk overwrite, timeout remediations, auth and deploy failures.
kind: living
status: current
read-when: investigating a regression, blank page, deploy failure, or data-access gate
---
# Critical incidents

Moved out of AGENTS.md. Load when investigating a regression or deploy failure.


### 2026-10-27 Select-all bulk action overwrote 447 email-domain classifications

What happened:
On the Customers triage list ("New email domains"), Albert selected the first 50
rows and applied "Not a Customer". The select-all control selected every row in
the list, so a second batch at 1:06-1:07 PM EDT set all 497 domains to `OTHER`
(Not a Customer). Only 50 were intended.

Impact:
447 domains that were still unreviewed (`new`) disappeared from triage and were
counted as Not a Customer for about 3 hours 20 minutes. No other table or column
was changed. There is no change history for `crm.ingested_domain.status`.

Root cause:
Select-all picked every loaded row, not just the visible page, and the bulk
"Apply to selected" wrote the whole selection with no count confirmation.

Recovery:
PR #19 fixed select-all to pick only the visible page. The old values were read
from a temporary Supabase point-in-time copy at 1:03 PM EDT (all 447 were
`new`). They were written back at 4:23 PM EDT in one guarded transaction:
447 rows restored, the intended 50 left as `OTHER`, and every other row
unchanged. The copy was then deleted. Plan, scripts and reviews are on branch
`claude/recursing-goodall-397ff6` (reviewed and approved by GLM).

Rule added to prevent recurrence:
A bulk action applies only to the rows the user can see, and must show the
exact count before a mass write. When data is overwritten without history,
recover from a separate point-in-time copy, never by guessing and never by
rolling back the live database.

Bulk actions apply only to rows visible on the page and confirm the exact count; recover overwrites from a point-in-time copy, never live rollback.

Evidence: docs/critical-incidents.md

<!-- kb-decision {"id":"popcrm-web.bulk-select-visible-page-only-2026-10-27-select-all-bulk-action-overwrote-447-email-domain-classificat","kind":"incident","scope":"bulk-select-visible-page-only","authority":"application","date":"2026-12-19","status":"settled","source":"docs/critical-incidents.md#2026-10-27-select-all-bulk-action-overwrote-447-email-domain-classifications","terms":["select-all bulk overwrite","bulk select visible page only"],"bindings":["docs/critical-incidents.md"],"includes":["Bulk actions apply only to rows visible on the page and confirm the exact count; recover overwrites from a point-in-time copy, never live rollback."],"excludes":["Never run mass updates without showing the exact visible-row count."],"exception_to":[],"supersedes":[]} -->

### 2026-06-22 Live-query refactor capped CRM screens

What happened:
After the TanStack Query refactor (`494b588`), primary CRM screens appeared to
lose most records. Customers loaded only the first 100 companies, Email Routing
only 50 messages, Pipeline/Programs only 100 opportunities, Notes only 50, Tasks
only 100, and related drawers/pickers/global search used the same partial slices.

Impact:
Production data was intact, but the UI presented partial datasets as complete
lists and produced wrong tab counts, related-record counts, overview stats, and
search results.

Root cause:
The refactor replaced global full loads with page-scoped query hooks but added
hard-coded client limits before server-side pagination/search/count contracts
existed. A bounded page query without an aggregate/count/search contract silently
lies in this CRM.

Recovery:
`698885b` restored full paged reads (`limit = -1`) for main CRM record surfaces,
drawers, command search, and overview stats. Follow-up work made Contacts load by
server segment, Customers load eagerly, Customers Triage load from
`api.crm_ingested_domain_list`, and Not-a-Customer/All load only on demand.

Rule added to prevent recurrence:
Do not add arbitrary positive limits to CRM list hooks unless the page also has
server-side pagination, search/filtering, and true aggregate counts. If a page
shows "All" or computes tab counts/client filters from a query, that query must
represent the full relevant dataset or a documented server segment with counts.

Do not add arbitrary positive limits to CRM list hooks without server pagination, search, and aggregate counts.

Evidence: docs/critical-incidents.md

<!-- kb-decision {"id":"popcrm-web.no-arbitrary-client-list-limits-2026-06-22-live-query-refactor-capped-crm-screens","kind":"incident","scope":"no-arbitrary-client-list-limits","authority":"application","date":"2026-12-19","status":"settled","source":"docs/critical-incidents.md#2026-06-22-live-query-refactor-capped-crm-screens","terms":["arbitrary query limits","no arbitrary client list limits"],"bindings":["docs/critical-incidents.md"],"includes":["Do not add arbitrary positive limits to CRM list hooks without server pagination, search, and aggregate counts."],"excludes":["Never run mass updates without showing the exact visible-row count."],"exception_to":[],"supersedes":[]} -->

### 2026-06-22 Contacts zero after Supabase cutover — contact view timeout/access gate

What happened:
`/contacts` showed 0 for every segment after the legacy-backend import,
even though the Supabase tables contained 8,654 contacts and 3,744 canonical
companies.

Impact:
The Contacts page looked empty for authenticated users and invited rerunning the
data import unnecessarily.

Root cause:
Two issues overlapped: users without a linked `app.profile.auth_user_id` could
authenticate but see no CRM rows, and the original `security_invoker`
`api.crm_contact_list` view timed out on the browser's third 1,000-row page when
PostgREST applied derived-field ordering/filtering.

Recovery:
The import was reconciled, affected profiles were linked to Supabase Auth users,
the frontend stopped server-side contact ordering/filtering, and migration
`20260622043000_crm_contact_segments.sql` preserved `api.crm_contact_list` as an
access-gated `security_invoker=false` view and added server-computed contact
segments/counts.

Rule added to prevent recurrence:
Verify authenticated REST page loads (`0-999`, `1000-1999`, `2000-2999`, etc.)
and profile/app-access mapping before changing contact segmentation or rerunning
the legacy import.

Verify authenticated REST page loads and app.profile.auth_user_id mapping before changing contact segmentation.

Evidence: docs/critical-incidents.md

<!-- kb-decision {"id":"popcrm-web.contact-segment-auth-page-loads-2026-06-22-contacts-zero-after-supabase-cutover-contact-view-timeout-a","kind":"incident","scope":"contact-segment-auth-page-loads","authority":"application","date":"2026-12-19","status":"settled","source":"docs/critical-incidents.md#2026-06-22-contacts-zero-after-supabase-cutover--contact-view-timeoutaccess-gate","terms":["contacts zero page timeout","contact segment auth page loads"],"bindings":["docs/critical-incidents.md"],"includes":["Verify authenticated REST page loads and app.profile.auth_user_id mapping before changing contact segmentation."],"excludes":["Never run mass updates without showing the exact visible-row count."],"exception_to":[],"supersedes":[]} -->

### 2026-06-22 Bad Gateway after deploy — Coolify proxy lost Docker socket

What happened:
After a successful deploy, `crm.designflow.app` returned 502 while the app
container was healthy and nginx inside the container returned 200.

Impact:
The live CRM was unreachable even though the new static bundle was running.

Root cause:
`coolify-proxy`/Traefik logged `Cannot connect to the Docker daemon at
unix:///var/run/docker.sock`, so Traefik could not discover the newly deployed
Coolify container and had no valid upstream.

Recovery:
Restarting `coolify-proxy` restored Docker provider discovery and the site
returned HTTP 200.

Rule added to prevent recurrence:
When live returns 502 after deploy, first check `docker ps`, app container logs,
and `docker exec <container> wget http://127.0.0.1/contacts`. If the app is
healthy but proxy logs show Docker provider errors, `docker restart coolify-proxy`
restores route discovery.

On 502 after deploy, check container health first; if Traefik lost the Docker socket, restart coolify-proxy.

Evidence: docs/critical-incidents.md

<!-- kb-decision {"id":"popcrm-web.coolify-proxy-502-recovery-2026-06-22-bad-gateway-after-deploy-coolify-proxy-lost-docker-socket","kind":"incident","scope":"coolify-proxy-502-recovery","authority":"application","date":"2026-12-19","status":"settled","source":"docs/critical-incidents.md#2026-06-22-bad-gateway-after-deploy--coolify-proxy-lost-docker-socket","terms":["coolify proxy 502","coolify proxy 502 recovery"],"bindings":["docs/critical-incidents.md"],"includes":["On 502 after deploy, check container health first; if Traefik lost the Docker socket, restart coolify-proxy."],"excludes":["Never run mass updates without showing the exact visible-row count."],"exception_to":[],"supersedes":[]} -->

### 2026-06-12 Every page blank — approvals schema mismatch + all-or-nothing loader

What happened:
After the redesign deploy, every page showed "Something went wrong / data could not be loaded."

Impact:
The whole CRM UI was unusable while signed in (no page rendered data).

Root cause:
`fetchApprovalThreads` requested `crm_licensor_approval_thread` fields that don't
exist in the retired backend (`licensor_name`, `approval_status`, `submitted_at`, `approved_at`,
`latest_comment`). The retired backend returned 403 for the unknown fields. The loader used
`Promise.all`, so that single rejection failed the entire bootstrap and blanked all pages.

Recovery:
Two commits: `29ea195` switched the loader to `Promise.allSettled` (resilience);
`3592b88` mapped approvals to the real fields (`property_name`, `stage`,
`submitted_date`, `response_date`, `due_date`, `licensor_comments`). Verified the
corrected query returns 200 and the live site loads.

Rule added to prevent recurrence:
Never load all collections all-or-nothing; verify requested fields against the real
actual source schema (`information_schema.columns`) before relying on them.

Verify requested fields against actual information_schema.columns and avoid all-or-nothing collection bootstrap.

Evidence: docs/critical-incidents.md

<!-- kb-decision {"id":"popcrm-web.verify-columns-no-all-or-nothing-2026-06-12-every-page-blank-approvals-schema-mismatch-all-or-nothing","kind":"incident","scope":"verify-columns-no-all-or-nothing","authority":"application","date":"2026-12-19","status":"settled","source":"docs/critical-incidents.md#2026-06-12-every-page-blank--approvals-schema-mismatch--all-or-nothing-loader","terms":["approvals schema mismatch","verify columns no all or nothing"],"bindings":["docs/critical-incidents.md"],"includes":["Verify requested fields against actual information_schema.columns and avoid all-or-nothing collection bootstrap."],"excludes":["Never run mass updates without showing the exact visible-row count."],"exception_to":[],"supersedes":[]} -->

### 2026-06-11 Migration: raw `docker run` → Coolify-managed deploy

What happened:
The app was running as a hand-labeled raw `docker run` container with no CI; it was
migrated to the compliant GitHub Actions → GHCR → Coolify pipeline and cut over.

Impact:
Brief, controlled cutover of `crm.designflow.app` (domains moved to the Coolify app,
old container removed). No data at risk (frontend stores none).

Root cause:
N/A (planned migration to meet the CI/CD operating rules).

Recovery:
N/A — verified live on the new pipeline; old container removed (image kept locally as a temporary artifact).

Rule added to prevent recurrence:
Production deploys go through the workflow only; the old raw-container runbook is
now break-glass only (see `docs/deployment.md`).

### 2026-06-22 Supabase profile links control whether signed-in users see CRM rows

What changed:
During the 2026-06-22 contacts incident, the imported data was present but a
signed-in user with no linked `app.profile.auth_user_id` saw empty CRM lists.
Linking the existing `app.profile` row to the Supabase Auth user and confirming
`app.app_access` for `crm` restored access. On 2026-07-03, Microsoft SSO for
some users failed before the app rendered with Supabase Auth's
`Database error saving new user` callback error because pre-seeded
`app.profile` rows had unique emails but no `auth_user_id`. A follow-up case for
`adweck@popcre.com` had the same callback error because the CRM profile email was
linked to an older Google Auth user with a different email.

Why:
RLS and API views are app-access gated. Supabase Auth can authenticate a browser
session while the CRM profile/app-access mapping is still missing or stale. The
first-login auth trigger must link imported profiles by email before inserting a
new profile, otherwise `app.profile.email` can collide and abort `auth.users`
creation. It must also relink same-email CRM profiles when their existing
`auth_user_id` points at an Auth user whose email does not match the CRM profile
email.

Future sessions should:
If one user sees zero records while service-role counts are nonzero, verify
`auth.users.id -> app.profile.auth_user_id` and the user's `app.app_access` row
for `crm` before debugging frontend filters or rerunning imports. If Microsoft
SSO redirects back with `error_description=Database error saving new user`, check
the shared-db migration `20260703172500_fix_crm_auth_profile_email_link.sql`,
follow-up migration `20260703220000_fix_crm_auth_profile_mismatched_email_relink.sql`,
the `app.handle_new_auth_user()` trigger function, and whether the user's
`app.profile.email` is unlinked or linked to an Auth user with a different email.

### 2026-06-30 DataTable horizontal scroll can be caused by header resize handles

What changed:
On 2026-06-30, Data Admin's department table showed a horizontal scrollbar even
when there was visible empty page space. Two causes overlapped: the page body was
capped at `max-w-6xl`, and `DataTable` rendered as `w-max` with resize handles
positioned `right-[-4px]`, making the last header cell overflow by 4px.

Why:
The table was being squeezed inside an artificially narrow centered wrapper; the
off-cell resize handle then created a scrollbar even when the table otherwise
fit.

Future sessions should:
Keep wide table pages full-width unless there is a deliberate readability reason
to cap them. If a table scrollbar looks unnecessary, verify with Playwright by
comparing the table wrapper's `clientWidth` and `scrollWidth`; do not trust the
visual screenshot alone. Current intended behavior is `DataTable` tables use
`min-w-full`, and resize handles stay inside header cells (`right-0`).
