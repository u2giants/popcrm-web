---
summary: Intentional quirks and do-not-fix notes: bootstrap failure tolerance, email-routing windows, deprecated account contracts, and more.
kind: living
status: current
read-when: a screen, filter, worker, or import path behaves surprisingly or looks wrong
---
# Intentional quirks and non-obvious decisions

Moved out of AGENTS.md so the always-load guide stays a router. Load this file when behavior looks wrong or surprising.


### Bootstrap loader tolerates a failing collection

Superseded on 2026-12-24 (issue #103): the start-up load this described no longer
exists. Each page loads its own lists, so one failing list shows its own error and
never blanks the app. See [Data loading](architecture.md#data-loading).

<!-- kb-decision {"id":"popcrm-web.bootstrap-all-settled-bootstrap-loader-tolerates-a-failing-collection","kind":"incident","scope":"bootstrap-all-settled","authority":"application","date":"2026-12-19","status":"superseded","source":"docs/quirks.md#bootstrap-loader-tolerates-a-failing-collection","terms":["bootstrap all settled","Bootstrap loader tolerates a failing collection"],"bindings":["src/"],"includes":["CrmDataContext.load() uses Promise.allSettled per collection so one failing view never blanks the whole CRM."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

### Commit stamp comes from build args, not git, in CI

Looks like:
`vite.config.ts` reads `process.env.COMMIT_HASH` / `COMMIT_DATE` before falling back to `git`.

Actually:
The Docker build context excludes `.git` (`.dockerignore`), so git is unavailable inside the image build; CI passes the values as Docker build args.

Why:
The app header shows the deployed commit + NYC time; without build args the stamp would be empty in CI builds.

The stamp is written into `index.html` as `build-commit` / `build-date` meta tags, never into the code with `define`. A commit number inside a bundle renamed that file and every file importing it on each release, so browsers re-downloaded an unchanged app (issue #121). It is not read from `/version.json`, which describes the server and may be newer than an open tab. `scripts/check-build-file-names.mjs` fails if file names change with the commit number.

Do not change because:
Removing the env path silently blanks the build stamp in production.

vite.config.ts reads COMMIT_HASH and COMMIT_DATE build args before falling back to git because Docker excludes .git.

Evidence: docs/quirks.md

<!-- kb-decision {"id":"popcrm-web.ci-build-arg-commit-stamp-commit-stamp-comes-from-build-args-not-git-in-ci","kind":"incident","scope":"ci-build-arg-commit-stamp","authority":"application","date":"2026-12-19","status":"settled","source":"docs/quirks.md#commit-stamp-comes-from-build-args-not-git-in-ci","terms":["ci build arg commit stamp","Commit stamp comes from build args, not git, in CI"],"bindings":["vite.config.ts"],"includes":["vite.config.ts reads COMMIT_HASH and COMMIT_DATE build args before falling back to git because Docker excludes .git."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

The header build label is written into index.html as meta tags, never compiled into the code with define, because a commit number inside a bundle renames unchanged files on every release.

Evidence: scripts/check-build-file-names.mjs

<!-- kb-decision {"id":"popcrm-web.build-label-in-index-html-build-label-lives-in-index-html","kind":"incident","scope":"build-label-in-index-html","authority":"application","date":"2026-12-25","status":"settled","source":"docs/quirks.md#commit-stamp-comes-from-build-args-not-git-in-ci","terms":["build label","commit stamp","file names","browser cache"],"bindings":[],"includes":["The header build label is written into index.html as meta tags, never compiled into the code with define, because a commit number inside a bundle renames unchanged files on every release."],"excludes":[],"exception_to":[],"supersedes":[]} -->

### `crm_licensor_approval_thread.stage` is free-form

Looks like:
There's no `APPROVAL_STATUSES` enum; tone/labels are keyword-matched (`approvalTone`, `isApprovalResolved` in `constants.ts`).

Actually:
The CRM approval `stage` field has no fixed choices, and the collection currently
has 0 rows.

Why:
The real schema differs from earlier assumptions; matching keywords is robust to unknown values.

Do not change because:
Hard-coding an enum would re-introduce the wrong field/value assumptions that caused the 2026-06-12 incident. Verify real values via the backend once approval data exists.

Treat crm_licensor_approval_thread.stage as free-form keyword-matched text; never hard-code an unverified status enum.

Evidence: docs/quirks.md

<!-- kb-decision {"id":"popcrm-web.approval-stage-free-form-crm-licensor-approval-thread-stage-is-free-form","kind":"incident","scope":"approval-stage-free-form","authority":"application","date":"2026-12-19","status":"settled","source":"docs/quirks.md#crm_licensor_approval_threadstage-is-free-form","terms":["approval stage free form","`crm_licensor_approval_thread.stage` is free-form"],"bindings":["docs/quirks.md"],"includes":["Treat crm_licensor_approval_thread.stage as free-form keyword-matched text; never hard-code an unverified status enum."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

### `customer_status` labels/tones are context-specific — `OTHER` is NOT a global label override

Looks like:
You could add `OTHER: 'Not a Customer'` to `format.ts` `LABEL_OVERRIDES` to relabel it.

Actually:
`OTHER` is a shared enum value — it also means "Other" for `chain_type`, `contact_type`,
and routing. The customer-status relabel/recolor lives in
`constants.ts:customerStatusLabel` / `customerStatusTone` (and `CUSTOMER_STATUS_LABEL`),
used only by the Customers table/drawer — never in the global `label()`.

Why:
A global `OTHER` override would wrongly rename every other column's "Other".

Do not change because:
Putting `OTHER` (or `UNASSIGNED`) into the global `label()` overrides silently
corrupts chain/contact/routing labels. Status colors: green active, yellow
potential, blue New Company (untriaged), gray Not-a-Customer — no red.

Keep OTHER relabeled as Not a Customer only in customer-status helpers, never in the global label() override map.

Evidence: docs/quirks.md

<!-- kb-decision {"id":"popcrm-web.customer-status-other-scoped-customer-status-labels-tones-are-context-specific-other-is-not-a-g","kind":"incident","scope":"customer-status-other-scoped","authority":"application","date":"2026-12-19","status":"settled","source":"docs/quirks.md#customer_status-labelstones-are-context-specific--other-is-not-a-global-label-override","terms":["customer status other scoped","`customer_status` labels/tones are context-specific — `OTHER"],"bindings":["docs/quirks.md"],"includes":["Keep OTHER relabeled as Not a Customer only in customer-status helpers, never in the global label() override map."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

### Customers Triage is ingested domains, not customer rows

Looks like:
You could load Customers → Triage from `api.crm_customer_list` rows where
`customer_status` is `UNASSIGNED`.

Actually:
Email-domain noise lives in `crm.ingested_domain` and is exposed through
`api.crm_ingested_domain_list`. Those rows are not customers and should
use the `CrmIngestedDomain` frontend type, not `Retailer`. The Triage table shows
domain evidence and a promote action; it must not render customer-only inline
status/chain edits or `CustomerDrawer`.

Why:
`core.customer` is the shared hub used by CRM, PM, DAM, and PLM. Random email
domains must never become shared customer rows. Promotion was removed entirely
by shared-db migration `20260629034600` (it had polluted the customer list);
ingested domains stay triage-only, and customers are created solely through the
curated customer path. `is_potential = true` still marks a curated customer we
have not yet done business with.

Future sessions should:
Keep customer lists and customer pickers on customer-scoped API contracts
(`api.customer_list` for shared/basic reads, or a CRM-specific
`api.crm_customer_*` view when CRM-owned fields are needed); keep Customers
Triage on `api.crm_ingested_domain_list`. Do not add new `account`-named API
contracts or callers. Existing `api.crm_account_list` / `api.crm_update_account`
objects are legacy compatibility names and should only be dropped after every
deployed client has moved to customer-named contracts. If a frontend change requires a new
view/RPC/policy/trigger, make that change in canonical `/worksp/shared-db` and
document it in the appropriate `u2giants/shared-db` `.md` file, not this repo's
vendored `shared-db/` mirror.

Customers Triage reads crm.ingested_domain via api.crm_ingested_domain_list and never mixes email domains into core.customer.

Evidence: docs/quirks.md

<!-- kb-decision {"id":"popcrm-web.customers-triage-ingested-domains-customers-triage-is-ingested-domains-not-customer-rows","kind":"incident","scope":"customers-triage-ingested-domains","authority":"application","date":"2026-12-19","status":"settled","source":"docs/quirks.md#customers-triage-is-ingested-domains-not-customer-rows","terms":["customers triage ingested domains","Customers Triage is ingested domains, not customer rows"],"bindings":["docs/quirks.md"],"includes":["Customers Triage reads crm.ingested_domain via api.crm_ingested_domain_list and never mixes email domains into core.customer."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

### Customer tabs use server segments

What changed:
Browser verification on 2026-06-28 showed broad
`api.crm_customer_list?select=*` reads and exact counts could still time out
after the account-to-customer contract rename. Migration
`20260629033000_crm_customer_segment_timeout_fixes.sql` adds
`api.crm_customer_segment_list(p_segment, p_limit)` and
`api.crm_customer_segment_counts()`.

Why:
The Customers page needs active, dismissed, and all counts/rows, but the browser
should not page or count the full customer compatibility view. Segment RPCs
filter `core.customer` directly and return the needed rows/counts quickly.

Future sessions should:
Keep Customers page tabs and active customer pickers on
`useCustomerSegmentQuery` / `useCustomerSegmentCountsQuery`. Do not restore
full browser paging or exact head counts against `api.crm_customer_list`.

Amended 2026-08-25: the Customers page now issues ONE
`useCustomerSegmentQuery('all')` read and buckets the rows in the browser
(`segmentOf` in `CustomersPage.tsx`); the Customers / Unclassified / Not a
customer tab counts are those bucket sizes. This is still a segment RPC read —
not full paging of `api.crm_customer_list` — so the timeout rule above holds.
Only the Triage count still comes from `crm_customer_segment_counts`. See
"Customer tab counts must equal the rows the tab renders" below.

Customers page tabs read from server segment RPCs instead of full paging or exact head counts on api.crm_customer_list.

Evidence: docs/quirks.md

<!-- kb-decision {"id":"popcrm-web.customer-tabs-server-segments-customer-tabs-use-server-segments","kind":"incident","scope":"customer-tabs-server-segments","authority":"application","date":"2026-12-19","status":"settled","source":"docs/quirks.md#customer-tabs-use-server-segments","terms":["customer tabs server segments","Customer tabs use server segments"],"bindings":["docs/quirks.md"],"includes":["Customers page tabs read from server segment RPCs instead of full paging or exact head counts on api.crm_customer_list."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

### Customer tab counts must equal the rows the tab renders

What changed:
On 2026-08-25 the owner reported the Customers tab reading `73` while the table
showed 27 rows, AT HOME STORES vanishing from Customers, and a row badged
"New Company" (Status) and "Potential" (Source) at once. All three were the
same defect: each tab was fetched by a different query, and the page then
applied extra client-side filters — a hidden `isSelectableCustomer(r.status)`
exclusion — that the server-side counts knew nothing about.

Actually:
There are TWO status axes on a customer row and they are not interchangeable.
`customer_status` is the CRM classification axis (`ACTIVE_CUSTOMER`,
`POTENTIAL_CUSTOMER`, `OTHER`, empty = New Company). `status` is the hub-wide
entity lifecycle (`active` / `inactive` / `potential`) shared with PM, DAM, and
PLM, and it tracks `is_potential`. A row can legitimately have an empty CRM
classification while the hub already tracks it as a prospect — that is exactly
what made AT HOME STORES read "New Company" + "Potential".

The hub axis cannot answer "is this a customer". `status = 'active'` only
means the ERP account record is active: the 2026-07-15 ERP import created 779
companies with `company_type = 'customer'` and `status = 'active'`, and that
set includes vendors, licensors and freight carriers (COLD LION TECHNOLOGIES,
Charles M Schulz Creative Associates, BRYDENS XPRESS). Inferring
ACTIVE_CUSTOMER from it (shipped and reverted 2026-08-25) mislabeled 101
companies. Only the curated `customer_status` says customer; unclassified rows
belong in Unclassified until a person classifies them.

Future sessions should:
Keep one fetch feeding every company tab, derive both the rows and the counts
from the same `segmentOf` predicate, and route every customer-status badge —
table, drawer, anything new — through `effectiveCustomerStatus` rather than
reading `customer_status` raw. Never widen that helper's hub fallback beyond
the explicit `is_potential` prospect flag. Never filter rows out
of a tab by a rule the tab count does not also apply — if ERP-inactive
customers should be hidden again, make it a visible, user-controlled filter,
not a silent one (the silent version hid 46 classified customers).

Compute Customers tab counts from the same dataset and filters rendered in the table; never infer customer_status from hub status.

Evidence: docs/quirks.md

<!-- kb-decision {"id":"popcrm-web.customer-tab-counts-match-rows-customer-tab-counts-must-equal-the-rows-the-tab-renders","kind":"incident","scope":"customer-tab-counts-match-rows","authority":"application","date":"2026-12-19","status":"settled","source":"docs/quirks.md#customer-tab-counts-must-equal-the-rows-the-tab-renders","terms":["customer tab counts match rows","Customer tab counts must equal the rows the tab renders"],"bindings":["docs/quirks.md"],"includes":["Compute Customers tab counts from the same dataset and filters rendered in the table; never infer customer_status from hub status."],"excludes":["Do not revert to all-or-nothing loading or conflate hub status with CRM customer_status."],"exception_to":[],"supersedes":[]} -->

### The legacy Buyer type covers all contacts
<!-- kb-decision {"id":"popcrm-web.legacy-buyer-type","kind":"contract","scope":"crm-contact-type","authority":"application","date":"2026-12-17","status":"settled","source":"docs/quirks.md#the-legacy-buyer-type-covers-all-contacts","terms":["Buyer lists and department mapping","contact","Buyer","eligible buyer","buyer Excel","triage"],"bindings":["src/features/crm/contact.ts","src/features/crm/buyerEligibility.ts","src/features/crm/buyerExcel.ts","src/features/crm/buyerExcel.test.ts"],"includes":["Legacy Buyer describes every CRM contact, including triage","Buyer Excel uses the current company relationship at export and import"],"excludes":["A legacy type or job title as evidence of eligibility","A department choice that assigns a contact to another company"],"exception_to":[],"supersedes":[]} -->

Sales uses the Contacts worksheet to map eligible contacts to departments. The
legacy [Buyer type](../src/features/crm/contact.ts) describes every CRM contact,
including triage. Buyer Excel uses the [company rule for Contacts and departments](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#contacts-and-departments)
on export and checks freshly loaded company relationships on import.

The [original workbook](https://github.com/u2giants/popcrm-web/commit/cb76889f) exported
general contacts and could assign a company to an unlinked contact through
the department choice. [The correction](https://github.com/u2giants/popcrm-web/commit/df745470)
added the buyer-population checks at both workbook boundaries.

The [buyer workbook test](../src/features/crm/buyerExcel.test.ts) checks the rows
exported, an eligibility change between export and import, and a pasted
department from another company. After confirmation, the importer checks each
contact's current eligibility, company and previous department before its
write. The tests cover an eligibility change during confirmation and between
row writes. The server write is a separate operation, so eligibility changes
after the last read still need a server-side guard.

### Contacts page customer segmentation and customer edit choices

What changed:
Contacts are customer-facing only when their linked customer has
`customer_status` `ACTIVE_CUSTOMER` or `POTENTIAL_CUSTOMER`. `Cust Contacts`
requires that customer and no department; `Dept. Contacts` requires that
customer and a department; all contacts not linked to a customer
belong in `Triage`.

Why:
Contacts linked to reviewed non-customers (`OTHER`) or untriaged customers were
previously appearing in customer/dept sections, which overstated the customer
contact list.

Future sessions should:
Keep `ContactsPage` customer dropdowns row-aware. Customer/dept rows should offer
only Active/Potential customers; triage rows may offer Active/Potential
plus `OTHER` ("Not a Customer") customers so users can classify contacts without
showing every customer in the system.

Likewise the Department dropdown is row-aware (`departmentOptionsFor`): it filters
`crm_department` by the row's selected customer (`idOf(d.retailer) === accountId`),
matching the pattern in `EmailDrawer`. With no customer selected it falls back to
all departments. Changing a row's customer also clears any department that no
longer belongs to the new customer. Choosing a department fills in a missing
customer, on contacts and on meetings, and never replaces one already chosen.
Both rules live once, in `src/features/crm/customerDepartment.ts` (issue #116). Previously the
Department column used a single static list of every department regardless of the
chosen customer.

### Contact relationship edits require customer context and explicit clear flags

What changed:
On 2026-06-23, the Contacts page and Data Admin contact cleanup were updated to
send the current customer (`retailer`) whenever editing relationship-owned fields
such as `department`, `contact_type`, or `scope`. Migration
`20260623024500_crm_update_contact_clear_relationship_fields.sql` updates
`api.crm_update_contact` with explicit `p_clear_*` flags so the UI can clear
customer, department, type, and scope values intentionally.

Why:
`core.contact_company.company_id` is required, so department/type/scope edits
must target a specific contact-company relationship row. The previous RPC used
`coalesce`, which made `null` mean "leave unchanged"; Data Admin's "Move and
Clear Type" and inline unassign actions could appear to work optimistically while
the database preserved the old value.

Future sessions should:
Do not remove the frontend fallback to the old RPC shape until the shared-db
migration is confirmed applied in production. When editing relationship-owned
contact fields, include the contact's current customer (or infer it from the
selected department) and use explicit clear flags rather than assuming `null`
will clear a backend value.
This is why the Contacts grid sends the current customer with every department
edit while Meetings sends it only when it fills one in: a meeting stores both on
its own row.

### Contacts load by Supabase server segment; avoid derived-field filters/order

What changed:
After the Supabase cutover, Contacts read through browser-safe API views. On
2026-06-22, `shared-db` migration
`20260622043000_crm_contact_segments.sql` preserved `api.crm_contact_list`, added
the explicit `app.has_app_access('crm')` guard, and introduced
`api.crm_contact_segment_list` / `api.crm_contact_segment_counts`. The Contacts
page now fetches Cust Contacts, Dept. Contacts, and Triage as server-computed
segments; All is lazy-loaded only when opened.

Why:
The original `security_invoker` view plus PostgREST ordering/filtering on derived
fields (`name`, `company_customer_status`) timed out during the paged browser
load (page `2000-2999`), so the app set contacts empty and the UI showed
all contact counts as 0 even though 8,654 contacts existed. Later, trying to cap
contact lists client-side hid most records. Server segments give each visible tab
complete data without forcing the All list to load immediately.

Future sessions should:
Do not re-add server-side `order('name')` or
`.in('company_customer_status', ...)` to contact fetches. Use
`crm_contact_segment_list.crm_segment = customer|department|triage` plus
`crm_contact_segment_counts`; keep table search/sort client-side inside the
loaded segment. `api.crm_contact_list` remains the generic/fallback contract. If
Contacts are zero, test the exact authenticated REST pages and check
`app.profile.auth_user_id` / `app.app_access` before assuming data is missing.

### Customer/vendor pickers label with hub `display_name` and filter hub `status`

What changed:
On 2026-07-17 the shared customer hub gained `core.customer.display_name` and a
three-state `status` (`active` / `potential` / `inactive`; most ERP-imported
rows are inactive), exposed through `api.crm_customer_list` /
`api.crm_account_list` and the `api.crm_customer_segment_list` RPC (shared-db
migrations `20260717122317`, `20260717125909`, `20260717160023`, with trigram
indexes for type-ahead). CRM customer pickers now label options with
`display_name ?? name` and default selectable options to hub-status
active/potential; the legacy `customer_status` axis no longer gates pickers
(except the Contacts triage "(Not a customer)" carve-out).

Why:
The Coldlion ERP import pushed the hub to 859 customers (707 inactive), so
pickers were unusable and showed long legal names.

Future sessions should:
- Build customer option lists with `customerPickerOptions` /
  `customerEditOptions` (+ `withCurrentCustomer` for edit contexts) from
  `src/features/crm/pages/_shared.ts`; labels via `customerLabel` in
  `format.ts` (`relatedName` also prefers `display_name`).
- Feed pickers from `useCustomerSegmentQuery('all', -1)` and filter client-side
  with `isSelectableCustomer(r.status)` — the RPC's `'active'` segment still
  filters the legacy `customer_status` axis and would hide ERP-active but
  CRM-untriaged customers.
- Keep the currently-referenced record reachable: a Combobox's selected label
  comes from its options, so the current (possibly inactive) customer must stay
  in the list; DataTable edit cells render from row data, so filter options
  freely there.
- Vendors (`core.factory`) have no `api.*` view and no picker in this app yet —
  opportunity `factory` is read-only via `crm_opportunity_list`
  (`factory_name`; adapters already pass through `factory_display_name` /
  `factory_status` for when the views expose them).

### Customer Rename edits the visible label, not the canonical name

What changed:
The Customer drawer exposes **Name → Rename**. It writes
`core.customer.display_name` through the guarded
`api.crm_update_customer(..., p_display_name)` contract added by shared-db
migration `20260826001704`. Blank names are rejected in the UI.

Why:
CRM lists and pickers deliberately render `display_name ?? name`. Updating only
`name` would appear to do nothing whenever a short display name exists, and the
underlying name may carry canonical ERP wording that a CRM label edit must not
silently replace.

Future sessions should:
Use `customerLabel` / `relatedName` everywhere a customer is displayed. A normal
CRM rename changes `display_name` only; do not rewrite `name`, customer identity,
classification, aliases, or ERP links as a side effect.

### Email Routing uses a recent feed plus server counts

What changed:
After the customer-contract rename, browser verification showed Email Routing
could still time out because the app paged the full joined
`api.crm_email_routing_queue` view and computed segment counts client-side.
Migration `20260629031500_crm_timeout_fixes.sql` adds
`api.crm_email_routing_recent(p_limit)` and
`api.crm_email_routing_segment_counts()`.

Why:
Production has enough historical emails that a broad joined queue read can hit
PostgREST statement timeouts and leave the UI empty or stale. The recent feed
limits `crm.email_message` first, then joins labels; the count RPC computes full
tab badges server-side.

Future sessions should:
Keep Email Routing's table on `useEmailStagePageQuery` with a positive limit,
and keep tab badges on `useEmailStageCountsQuery`. Do not load every email for
Email Routing or use full queue paging to compute counts. Small explicit-limit global search against
`api.crm_email_routing_queue` is still acceptable.

Live email changes refresh the list and counts at most once every 10 seconds, even
during a long import (#124). `SUBSCRIBED` means only that the live channel connected;
the slow poll waits for its separate `system` message with status `ok`. Do not slow
it on `SUBSCRIBED` alone, or staff could see old counts with nothing to correct them.
When a background tab's sign-in expires, the service closes the channel (`CLOSED`) and
the client never retries, so `realtime.ts` opens a new one after 30 seconds. Do not
call `removeChannel` on the closed one: the client removes by name, so it would drop
the new channel too.

### Email Routing starts with domain routing (2026-10-28)

What changed:
Email Routing's first tab, **Domains**, lists ingested domains classified
`ACTIVE_CUSTOMER`/`POTENTIAL_CUSTOMER` (Customers → New email domains) that are
not yet routed. Routing a domain appends it to the chosen customer's
`routing_aliases` through `api.crm_update_customer`; no schema change. A domain
counts as routed when a customer lists it in its aliases or it has an
auto-linked `customer_id`, and then leaves the tab.

The worker (`routeEmail`, email task only) skips mail with no customer domain
on it as `SKIPPED` / `routing_method = NO_CUSTOMER_DOMAIN`. A customer domain
equals, or is a subdomain of, a customer's domain or alias, or a classified
customer ingested domain. That rule has one home, `shared/crm-rules/domains.mjs`,
used by the worker and the website; never decide ownership with a database text
search, which filed mail from look-alike domains under the wrong customer (#99).
`reroute` (timer 00/06/12/18:05) also demotes unassigned `UNROUTED`
mail that fails that gate and rechecks every `NO_CUSTOMER_DOMAIN` row, so
routing a domain pulls earlier mail back that night. When
several customers own a domain, an exact alias wins, then an exact own domain;
otherwise the mail stays unrouted.

The tab's Classification column reclassifies a mistaken customer tag. Its
"Create new customer" option calls `api.crm_create_customer`
(popcre/shared-db#4984, owner-requested human-reviewed creation); insert
triggers link the ingested domain and attach contacts on it.

Future sessions should:
Never demote mail that already has a company. Keep `NO_CUSTOMER_DOMAIN` as the
recheck marker; changing it strands earlier skipped mail. Host workers run from
the canonical checkout, so pull `main` there after worker changes.

### Manual email routing survives the 6-hourly reroute sweep (2026-11-18)

What changed:
A person's assignment on an email is final for the company. `reroute` never
changes the company of a row whose `routing_method` is `MANUAL` — it may still
add the department or program beneath the company the person chose
(`mayReroute` in `workers/lib/worker-foundation.mjs`). Every reroute write is
also a compare-and-set gated on the routing status and company that were read
(`.select('id')`), so an edit made while the job is running is left alone and
counted as `changed underneath` in the run's final log line instead of being
overwritten from a stale snapshot.

Why:
The sweep treated a same-priority company swap as an improvement, so the
deterministic answer could replace a manual assignment on the next run, and the
unconditional `.eq('id')` update could overwrite a concurrent edit
(full-codebase audit 2026-11-18, issue #36).

Future sessions should:
Never let `reroute` move a `MANUAL` row's company, and never drop the
status/company compare-and-set from its writes. The protection depends on the
word `MANUAL`, so every screen that changes a customer, department or program
must save through `manualRouteChange` in `src/features/crm/emailRouting.ts`. It
clears the levels below a change, derives the status and sets `MANUAL`. The
email side panel once had its own rules and left the method unchanged, so its
choices could be replaced (issue #100). The method is never picked by hand.

### The sender's contact card opens from the email drawer at the Department setting (2026-11-05)

What changed:
In the email drawer, the **From** address is a right-click target: the context
menu lists every contact whose email matches the sender address ("Open contact
card — Name / Customer") plus "Copy address"; with no match it says so instead
of inventing one. A plain click opens the card directly when exactly one contact
matches. The card stacks on top of the email drawer (`ContactDrawer` renders
after it) and lands scrolled to the Department row with a one-shot highlight.

The contact card's Department row is no longer read-only: it is a
customer-filtered combobox saving through `crm_update_contact` exactly like the
Contacts grid, and a contact without a customer inherits the department's
customer when a department is set. This is the manual counterpart to worker
auto-routing: `findDepartment` in `workers/crm-worker-supabase.mjs` assigns a
department automatically only when the sender's contact has exactly one
department link for that company, so setting it here is what moves that sender's
other mail out of Needs department on the next `reroute` sweep.

Future sessions should:
Keep the drawer's department edit going through `useUpdateContactMutation` (the
RPC owns the `core.contact_company` link and clear flags) rather than a direct
table write, and keep the From-address menu matched on the full address, not a
domain.

### Not-customer rules are administrative settings

What changed:
The rule editor lives in Settings, not in the Email Routing work queue. Settings
shows separate, always-visible inputs for an exact email address and an entire
domain, plus a separate subject-pattern control. Domain input accepts either
`example.com` or `@example.com` and stores the normalized domain.

Why:
These rules change automated routing behavior for everyone, so they are
administrative configuration rather than a per-message routing action.

Future sessions should:
Keep the editor in `SettingsPage` via `IgnoreRulesPanel`. Address and domain
rules must continue to apply only when an email contains no recognized Customer
domain; a known Customer participant must take precedence over a not-customer
rule.

### Fireflies health does not prove meeting ingestion

What changed:
On 2026-06-14, `/health` for `crm-fireflies.designflow.app` returned 200 and the
`popcrm-fireflies` container was running, but the CRM backend had only 27
meeting-note rows with latest meeting date `2026-04-14`. The Fireflies API listed
newer transcripts through `2026-06-11`, while worker/proxy logs showed no recent
webhook deliveries.

Why:
The health endpoint only proves the webhook server is reachable. It does not
prove Fireflies is configured to send "transcription complete" events to
`https://crm-fireflies.designflow.app/s/fireflies-webhook`. Even a correct
webhook does not cover the whole team: Fireflies sends only meetings owned by the
connected account. On 2026-12-25, 81 of the 89 meetings listed since 2026-04-01
were missing from the CRM, nearly all of them owned by a colleague
([issue 178](https://github.com/u2giants/popcrm-web/issues/178)).

Future sessions should:
When meeting ingestion is stale, first check who owns the missing meetings. Then check CRM row dates, the logs of `popcrm-worker` in Coolify,
proxy logs, and the Fireflies dashboard webhook configuration before debugging
the frontend. Do not assume a green Fireflies badge means notes are ingesting.

### A partial unique index cannot be an upsert's conflict target

Looks like:
`upsert(row, { onConflict: 'fireflies_transcript_id' })` is safe because that
column has a unique index.

Actually:
The index is partial (`where fireflies_transcript_id is not null`). The API sends
column names only, and Postgres does not accept a partial index from those. It
refuses the whole write with "there is no unique or exclusion constraint matching
the ON CONFLICT specification" (42P10). From commit `946c713a` until 2026-12-25
this refused every new Fireflies meeting, while the tests passed (issue #129).

Future sessions should:
Name columns that a full unique index covers exactly; meetings use
`external_source,external_id`. A partial index still rejects duplicates, as error
23505, so handle that where it means "already stored". The test database
`workers/lib/fake-supabase.mjs` refuses the same upserts: when a worker starts
upserting into another table, copy that table's unique indexes from
`shared-db/supabase/migrations` into its `UNIQUE_INDEXES` list.

### CRM host workers live in this repo

What changed:
On 2026-06-26, the active CRM host worker runtime moved into
`workers/crm-worker-supabase.mjs` in this repo.
Installed systemd units use the templates in `systemd/`. Since 2026-12-25
`fireflies-server` runs from the released image as the Coolify app `popcrm-worker`,
not from a server folder ([details](deployment.md#the-meetings-service-popcrm-worker)).

Why:
The CRM backend source of truth is Supabase.com and canonical schema/docs live in
`/worksp/shared-db`. Retiring an old backend must not affect Outlook ingest,
reroute, contact sync, summaries, ignore-rule sweeps, opportunity chat, or
Fireflies ingestion.

Future sessions should:
Keep `/home/ai/.crm-worker.env` out of git. It must include `SUPABASE_URL` and
`SUPABASE_SECRET_KEY` (or the old `SUPABASE_SERVICE_ROLE_KEY` until issue #127 is
finished); do not put server keys in Vite/browser config.
After changing worker code, run `node --check workers/crm-worker-supabase.mjs`
and relevant one-shot systemd smoke tests. Unknown domains must continue to go
through `crm.record_ingested_domain(...)`, not direct `core.customer` inserts.

### Triage classification writes through an RPC, never the table

Looks like:
`crm.ingested_domain` just needs `GRANT UPDATE ... TO authenticated`, as the
Postgres error message helpfully suggests.

Actually:
Classifying a triage domain failed in production with `permission denied for
table ingested_domain (42501)` because the app updated the table directly.
`ingested_domain` was the ONLY table the app writes that `authenticated` cannot
update — checked with `has_table_privilege`, which unlike
`information_schema.role_table_grants` accounts for inherited and PUBLIC grants;
that view shows zero rows for every `crm` table and is misleading. Taking the
error's advice would have made it the first browser-writable `crm` table and
skipped the `app.has_app_access('crm')` check every other CRM write enforces.

Future sessions should:
Write it through `api.crm_update_ingested_domain(p_ingested_domain_id, p_status)`
(shared-db issue #1516, in production 2026-08-25), which enforces app access and
rejects any status outside `new` / `ACTIVE_CUSTOMER` / `POTENTIAL_CUSTOMER` /
`OTHER`. Status is the only classifiable field. When a browser write fails on
permissions, check `has_table_privilege` before believing the hint, and add an
`api` RPC rather than a table grant.

### Adding a salesperson takes three separate grants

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

### A parent and its banner share one email domain but stay separate customers

Looks like:
Two customers on one email domain is a duplicate to be merged.

Actually:
Ross Stores and its dd's banner are one company commercially but must stay two
customers in the CRM, and every dd's buyer writes from `@ros.com`. Same shape
applies to any parent/banner pair. Three separate pieces make that work, and all
three must be present or the pair silently mis-routes:

1. **The parent owns the domain.** `core.customer.domain` holds `ros.com` on
   ROSS STORES INC SUPPLIERS only. `domain` must stay unique across customers:
   `core.match_customer` treats an exact domain hit as a confident ERP/PLM link,
   so two customers holding one domain would make that link a coin toss.
2. **The banner carries the domain as a routing alias.** dd's has `ros.com` in
   `routing_aliases`, which makes it a *candidate* for the domain
   (`customerOwnsDomain` reads `domain` and `routing_aliases`) without claiming
   ownership. An alias containing `.` or `@` is deliberately ignored by
   `aliasMatchesSubject`, so a domain alias never leaks into subject matching.
3. **A shared-domain rule picks between the candidates per message.**
   `SHARED_DOMAIN_RULES` in `workers/crm-worker-supabase.mjs` maps
   `ros.com` -> keywords (`DDS`, `DD'S`, `NYBO`) matched against the *sender
   display names* on that message, and name fragments matched against the
   candidate customers. A dd's-branded message routes to dd's; anything else
   falls through to the parent: when the rule does not fire,
   `matchingRetailersByDomain` returns the candidate that owns the domain, and
   null only if nobody owns it. That fallback matters because `reroute` replays
   stored messages, which no longer carry sender display names — without it,
   every historical message on a shared domain would go unrouted the moment a
   banner is added.

Both customers must have `customer_status` of ACTIVE_CUSTOMER or
POTENTIAL_CUSTOMER — every matcher filters on that, so a status-less customer is
invisible to routing no matter how its domain and aliases are set.

Contact sync has no message to judge by, so it never applies the rule: it
assigns contacts to whichever customer owns the domain outright, and logs and
skips the domain if no one owns it. Adding a banner therefore never silently
re-parents existing contacts.

Merging customers is a real button: tick two or more rows on the Customers grid
and press Merge. Pick one survivor; every other selected row is preflighted and
then merged into it through `api.db_data_admin_preview_customer_merge` and
`api.db_data_admin_merge_customer`, with a fresh preview token and operation id
for each pair plus one typed reason. The engine moves contacts, email, programs
and ERP source references onto the survivor, keeps discarded names as aliases,
and writes audit rows. If a later merge fails, completed merges remain complete
and the dialog explicitly reports how many succeeded; untouched rows remain.
Two gates live outside this repo and are reported as result codes, not thrown
errors: the caller needs the `administrator` role plus explicit `admin` app
access (`app.require_db_data_admin_access`), and the
`app.db_data_admin_feature_gate` row for `merge_execute` must be enabled. The
dialog explains both in plain language rather than failing silently.

Consolidating routing onto one customer does not require a database merge:
`domain` holds one domain, and `routing_aliases` (editable in the customer
drawer) holds any number more. Both are read by `customerOwnsDomain`, so a
second domain added as an alias routes its email to that customer. An alias
containing `.` or `@` is domain matching only; a plain word is subject matching
only. The merge UI is for true duplicate records, not routing consolidation.

Future sessions should:
Add a new pair by setting the parent's `domain`, adding the same domain to the
banner's `routing_aliases`, giving both a customer status, and adding a
`SHARED_DOMAIN_RULES` entry keyed on how the banner's people actually sign their
mail. Verify with `workers/shared-domain-rules.test.mjs`. Never solve it by
putting the same `domain` on both customers, and never merge the two records.

### Full-table worker reads must page, and Customer domain is curated by hand

Looks like:
`crm('email_message').select(...).limit(100000)` reads the whole table.

Actually:
PostgREST caps any single response at its `db-max-rows` ceiling, so that call
silently returned only the first ~1000 of 16999 messages. `contact-sync` had
been evaluating 271 of 1453 addresses every night, and hundreds of sender
domains (including `lidl.us`, a real customer with 104 emails) never reached
Triage. `reroute`, `summarize`, and `apply-ignore-rules` read the same way.

Future sessions should:
Use `fetchAllRows(() => crm('table').select(...))` in
`workers/crm-worker-supabase.mjs` for every full-table read. It pages by
**keyset** (`.order(id).gt(id, last).limit(n)`), not offset: `reroute` and
`applyIgnoreRules` update the very rows their own filter selects, and under
offset paging each committed update shifts later rows up one offset, so the job
skips exactly as many rows as it just changed. `ROW_PAGE_SIZE` stays below the
server ceiling so a short page always means end-of-table, never a silent
server-side truncation.

Fixing the cap made the batch jobs much bigger, and two things had to follow.
`reroute` now walks ~12.8k messages instead of ~1k and blew through its 30-minute
`TimeoutStartSec` mid-run (`systemd/popcrm-reroute.service`, now 3h). And
`routeEmail` re-read the ignore rules and the whole customer list *per message*,
which was invisible at 1k messages and dominant at 12.8k, so reference reads go
through `cachedReference` with a 60-second TTL. When changing a job's coverage,
re-check its unit timeout and its per-row query count. The customer lists used
to match a subject alias or company name, the customers offered to the AI
fallback, and the ignore rules page the same way (issue #112); the arrays behind
`cachedReference` are shared, so copy one before sorting it. Programs, departments,
contact department links and customer order patterns are read the same way and
matched in memory (issue #118): a lookup inside `routeEmail` or `normalizeRoute`
must never cost a request per message, and `workers/routing-lookups.test.mjs`
fails if one does. An edit to those tables can take up to 60 seconds to affect
routing. Never reintroduce a bare high `.limit()` as a way to
"get everything". After a change, run one-shot `systemctl start popcrm-<job>` and
check the job's own counter line in `journalctl` against a `count(*)` in the
database — a suspiciously round or small evaluated count means the cap is back.

Clearing a Customer domain writes an **empty string**, not `null`:
`api.crm_update_customer` coalesces every argument, so `null` means "leave
unchanged" and there is no way to express "clear it". Verified harmless inside
this app — `core.match_customer` uses `nullif(...)` on the probe, the shared
domain rule never matches an empty stored value, and every frontend check is
falsy-based — but unverifiable for PM/DAM/PLM, which share `core.customer`.
Tracked as shared-db issue #1615 (add `p_clear_domain`, following the
`p_clear_*` precedent from `20260623024500`); until it lands, do not write code
that treats `domain is not null` as "has a domain".

`core.customer.domain` is stored bare (`target.com`), never scheme-prefixed.
64 legacy rows held `https://target.com`, which email routing still accepts
but could never match `core.match_customer`'s exact
domain compare, so ERP/PLM auto-linking silently failed for every one of them.
The Domain input normalizes scheme, `www.`, path, and a pasted address away,
and rejects anything that is not domain-shaped.

`core.customer.domain` stays human-curated: it is editable in the customer
drawer (`DomainField`), and `suggestDomainFromEmails` proposes the most common
domain among that customer's own contacts as a one-click accept. The suggestion
never writes on its own, and ingested domains still never write to
`core.customer`.

### Customer logos use token domains plus optional full-logo overrides

Looks like:
Logos might have been migrated from Twenty as uploaded files.

Actually:
Twenty's `company` table has **no logo/avatar/image column** — Twenty rendered
logos live from each company's domain via its `twenty-favicon` service. There was
nothing to migrate from Twenty. Compact token logos prefer the stored
`logo_url` when one exists (an upload is an explicit human override) and
otherwise come from `img.logo.dev` keyed on `retailer.domain` (token
`VITE_LOGODEV_TOKEN`); a stored logo is `object-fit: contain` inside the round
mark so wordmarks are not cropped. Until 2026-08-26 the round mark ignored
`logo_url` entirely, so brands logo.dev does not know (Ross / `ros.com`) kept
showing the initials placeholder after a successful upload. Full-width
logos come from `api.crm_customer_list.logo_url`, which prefers the CRM manual
override stored at `core.customer.metadata.crm_logo_url` and falls back to the
PLM-imported `plm.customer_import.logo_url`. The Data Admin → Logos tab can
upload full logos to the `crm-customer-logos` Supabase Storage bucket, save a
full logo URL, clear the override, or update the token-logo domain. Since
2026-08-25 the same upload / URL / remove actions also live in the customer
drawer (`CustomerLogoField`), so a logo can be changed from any customer record
without going through Data Admin.
The publishable logo.dev token is stored in 1Password at
`op://vibe_coding/logo.dev publishable token - popcrm-web/password` and mirrored
to the GitHub Actions secret `LOGODEV_TOKEN`.

Why:
The user's "uploaded" Twenty logos never existed as stored files; domain-derivation
is the same mechanism Twenty used.

Do not change because:
Don't go looking for legacy Twenty logo files — there weren't any. Preserve the
two-layer contract: token domain on `core.customer.domain`; full logo URL from
CRM override first, then PLM import. Do not write CRM uploads back into
`plm.customer_import`.

### The Customer column renders and sorts from an unfiltered brand map

What changed:
On 2026-08-25 every Customer column was made identical to the Customers page —
logo plus the spelled-out name (`CustomerRelationLogo variant="token-name"`).
Two things had to be fixed for that to actually work:

- **Logos.** The row-level list views (`api.crm_contact_list`,
  `crm_department_list`, `crm_email_routing_queue`, …) do **not** expose
  `company_domain`, and `fetchCustomerPickerList` hard-codes `domain: null` /
  `logo_url: null`. The segment feeds only carry curated active/potential
  customers. So a row linked to an ERP-only customer (TRANSWORLD ENTERTAINMENT,
  display name FYE, domain `fye.com`) drew an initials badge even though the
  link and the domain were both correct. `CustomerRelationLogo` now resolves
  domain/logo/display name through `useCustomerBrandMap()`
  (`fetchCustomerBrands` → unfiltered `api.crm_customer_list`, ~800 rows).
- **Sorting.** Columns sorted on the legal name, so FYE sorted under T. Retailer
  `sortValue` / `filterValue` / search text now go through
  `useCustomerDisplayName()`, and the Customers/Data Admin name columns use
  `customerLabel`.

Why:
An initials badge on a linked row reads as "the link is broken" when the link is
fine — the display layer simply could not see the domain.

Future sessions should:
- Resolve any customer relation's on-screen name with `useCustomerDisplayName()`
  and never sort or filter on `name` directly; `display_name` is what the reader
  sees.
- Reach for `useCustomerBrandMap()` (not the picker or segment feeds) whenever a
  screen needs a customer's domain or logo — those feeds are deliberately
  filtered and drop `domain`.
- Leave `customerById` props alone: they still supply names for rows the brand
  map has not loaded yet.

### Supabase profile links control whether signed-in users see CRM rows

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

### Admin impersonation is a frontend "view as", not a data-layer switch

Looks like:
Impersonation might run queries under the target user's Supabase session so RLS
returns their rows.

Actually:
It is a **frontend identity overlay**. `src/auth/auth.tsx` keeps the real
signed-in account (`realUser`) and, when an admin impersonates, an
`impersonating` `AppUser`; `useAuth().user` returns `impersonating ?? realUser`.
The Supabase session never changes — the admin's own JWT still authorizes every
request. This is correct here because CRM `api.crm_*` list views gate on **app
access**, not per-user row ownership: every crm-access user sees the same shared
rows. The only things that vary per user are the rendered identity and
role-gated UI (e.g. Email Routing's `canSeeAll = /admin/`), and those read
`useAuth().user`, so the overlay reproduces them faithfully. Impersonation is
admin-only (`isAdmin` from `realUser.roles`), persisted per tab in
`sessionStorage` (`popcrm_impersonate`), and cleared on stop/logout.

The user list comes from the admin-gated `api.crm_admin_user_list()` RPC in
canonical `/worksp/shared-db` (migration
`20260715184500_crm_admin_user_list.sql`) — the browser cannot read the `app`
schema directly, so identity listing must go through an `api` function. A
follow-up migration `20260715223108_crm_admin_user_list_exclude_service_accounts.sql`
filters service/test accounts (`%@example.com`, `svc@%`, `codex%`, `%e2e%`) out
of that RPC so the picker lists only real people; extend the denylist there
(server-side), not in the frontend.

Do not change because:
Adding a real per-user session switch (service-role or minted JWTs) would be a
large, security-sensitive backend build that returns identical rows anyway,
since the data is shared. If per-user row scoping is ever added to the CRM
views, revisit whether the overlay still reflects reality.

Admin emails:
`app.handle_new_auth_user()` auto-grants the `administrator` role to
`u2giants@gmail.com` and `albert@popcre.com` on first SSO login (same migration
also backfilled albert's existing profile). Impersonation and any other
administrator-gated capability follow the DB role, not a frontend allowlist.

### `src/components/ui` is hand-maintained, imports from `radix-ui`

Looks like:
Standard shadcn output you could regenerate with the CLI.

Actually:
Primitives are hand-authored here and import from the unified `radix-ui` package (e.g. `import { Dialog } from "radix-ui"`), not `@radix-ui/react-*`.

Why:
Matches the existing primitives and the installed dependency set.

Do not change because:
Running `npx shadcn add` may rewrite these with a different import style and break the build.

### `VITE_*` is build-time, not runtime

See Credentials and environment / `docs/deployment.md` — a static SPA bakes config at build, so there is no Coolify runtime env for app config.

### DataTable horizontal scroll can be caused by header resize handles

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


### A drag-copy over several rows is a bulk edit

Changed 2026-12-24 (issue #115).

In DataTable a drag-copy that changes two or more rows saves like a bulk edit: six rows at a time through writeRows, marked bulk, with one summary, failed rows left selected, and no sender sweep on Email Routing. A drag-copy that changes one row stays an ordinary single edit, so a department copied to one message still carries over to that sender's other unassigned mail. Closing the table during a drag saves nothing.

Evidence: src/components/app/DataTable.fill.test.tsx

<!-- kb-decision {"id":"popcrm-web.table-drag-copy-bulk-a-drag-copy-over-several-rows-is-a-bulk-edit","kind":"incident","scope":"table-drag-copy-bulk","authority":"application","date":"2026-12-24","status":"settled","source":"docs/quirks.md#a-drag-copy-over-several-rows-is-a-bulk-edit","terms":["drag-copy","fill handle","bulk edit","writeRows","sender sweep"],"bindings":[],"includes":["In DataTable a drag-copy that changes two or more rows saves like a bulk edit: six rows at a time through writeRows, marked bulk, with one summary, failed rows left selected, and no sender sweep on Email Routing. A drag-copy that changes one row stays an ordinary single edit, so a department copied to one message still carries over to that sender's other unassigned mail. Closing the table during a drag saves nothing."],"excludes":[],"exception_to":[],"supersedes":[]} -->

Bulk edits, many-row drag-copies, the Departments import and the Email Routing sender sweep run inside runBatch (src/features/crm/cacheMap.ts), so each list refreshes once when the job ends, even if rows fail. Until the last job ends, or for 30 seconds, refreshAfter and refreshAfterLiveChange wait, for every kind of record; refreshEverything does not. A page passing onCellEdit to DataTable must also pass runBatch as runBulk, or each saved row reloads the lists. Live updates then reload them once more.

Evidence: src/features/crm/cacheMap.test.ts

<!-- kb-decision {"id":"popcrm-web.grouped-list-refresh-many-saves-at-once-refresh-the-lists-once","kind":"rule","scope":"grouped-list-refresh","authority":"application","date":"2026-12-25","status":"settled","source":"docs/quirks.md#a-drag-copy-over-several-rows-is-a-bulk-edit","terms":["bulk edit","runBatch","runBulk","grouped refresh","reload after each row"],"bindings":[],"includes":["Bulk edits, many-row drag-copies, the Departments import and the Email Routing sender sweep run inside runBatch (src/features/crm/cacheMap.ts), so each list refreshes once when the job ends, even if rows fail. Until the last job ends, or for 30 seconds, refreshAfter and refreshAfterLiveChange wait, for every kind of record; refreshEverything does not. A page passing onCellEdit to DataTable must also pass runBatch as runBulk, or each saved row reloads the lists. Live updates then reload them once more."],"excludes":[],"exception_to":[],"supersedes":[]} -->

### "Delete" archives contacts/customers/programs but hard-deletes notes/tasks/meetings

Looks like:
Every record type has a Delete button with a confirm dialog, so users may expect the same thing everywhere.

Actually:
Two different semantics, on purpose (plan_crm_basic_crud.md, shared-db #5791/#5808):

- Contacts archive into `crm.contact_ext.archived_at` (CRM-owned stamp, same
  table the defunct marking uses). The contact disappears from CRM lists but
  the row, its emails, meetings, notes and links stay; PIM/DAM are unaffected.
- Customers archive into `crm.customer_ext.archived_at` — NOT
  `core.customer.status`, because PIM filters that column and a CRM archive
  must not hide a customer from other apps. Archiving is refused while the
  customer still has non-archived programs; the refusal message names the count.
- Programs (opportunities) archive via `crm.opportunity.status='archived'`
  and drop out of the pipeline views.
- Notes, tasks and meeting notes have no inbound references and are
  hard-deleted immediately (no archive).

Restoring an archived contact/customer/program is a database action (clear the
stamp / status); there is no UI undo. Merging two contacts moves every link to
the kept one and archives the dropped one in the same transaction.

Access roles differ per action: any CRM user can add a contact; contact
archive/merge need administrator or sales; program create/archive and customer
archive allow administrator, sales or licensing.

## Ingested-domain `email_count` is pinned by contact sync (2026-11-08)

`crm.record_ingested_domain` adds 1 per call and stamps `last_seen_at`, so
contact sync then sets `email_count` to the real number of email messages naming
that domain: the value means "emails", not "times recorded". Since issue #123 it
writes a domain only when the domain is new or that number differs from the
stored one. More mail moves "Last seen" to the time of the run; a number that
went down is corrected without moving it. `domainsRecorded` in the
`contact_sync_done` log line counts only these real writes, so a quiet night
reports a few or none, not every unknown domain. "Last seen" values stamped
before that change were not repaired. A Fireflies meeting's +1 is
overwritten on the next daily sync. The buyer `contact_company` insert is an
on-conflict-ignore upsert (PR #26), so a re-run cannot fail on that key.
