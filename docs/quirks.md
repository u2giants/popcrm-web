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
use the `CrmIngestedDomain` frontend type, not `Customer`. The Triage table shows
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
<!-- kb-decision {"id":"popcrm-web.legacy-buyer-type","kind":"contract","scope":"crm-contact-type","authority":"application","date":"2026-12-17","status":"superseded","source":"docs/quirks.md#the-legacy-buyer-type-covers-all-contacts","terms":["Buyer lists and department mapping","contact","Buyer","eligible buyer","buyer Excel","triage"],"bindings":["src/features/crm/contact.ts","src/features/crm/buyerEligibility.ts","src/features/crm/buyerExcel.ts","src/features/crm/buyerExcel.test.ts"],"includes":["Legacy Buyer describes every CRM contact, including triage","Buyer Excel uses the current company relationship at export and import"],"excludes":["A legacy type or job title as evidence of eligibility","A department choice that assigns a contact to another company"],"exception_to":[],"supersedes":[]} -->

The legacy type was replaced by [the current CRM record types](#crm-record-types-and-buyer-eligibility).

### CRM record types and Buyer eligibility

The [CRM model](../src/lib/types.ts) uses `Customer` for customer records and
`CrmContact` for all contacts, including triage. Related records use the
`customer` field, and departments use `primary_contact` for the primary contact.

The [Buyer workbook](../src/features/crm/buyerExcel.ts) applies the
[Contacts and departments rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#contacts-and-departments)
through [`isBuyer`](../src/features/crm/buyerEligibility.ts) on export and against
freshly loaded relationships on import. `SALES_CUSTOMER_STATUSES` contains the
two eligible statuses, `ACTIVE_CUSTOMER` and `POTENTIAL_CUSTOMER`.
[`CUSTOMER_STATUS_OPTIONS`](../src/features/crm/constants.ts)
supplies the full Customers page picker, including `OTHER` and `UNASSIGNED`.

The [original workbook](https://github.com/u2giants/popcrm-web/commit/cb76889f) exported
general contacts and could assign a company to an unlinked contact through
the department choice. [The correction](https://github.com/u2giants/popcrm-web/commit/df745470)
added the buyer-population checks at both workbook boundaries.

The [Buyer workbook test](../src/features/crm/buyerExcel.test.ts) includes contacts
at both eligible statuses and excludes unlinked contacts and contacts with
`OTHER` or missing status. It also checks an eligibility change between export
and import and a pasted department from another company. After confirmation, the importer checks each
contact's current eligibility, company and previous department before its
write. The tests cover an eligibility change during confirmation and between
row writes. The server write is a separate operation, so eligibility changes
after the last read still need a server-side guard.

Evidence: src/features/crm/buyerExcel.test.ts

<!-- kb-decision {"id":"popcrm-web.crm-contact-type-crm-record-types-and-buyer-eligibility","kind":"incident","scope":"crm-contact-type","authority":"application","date":"2026-12-31","status":"settled","source":"docs/quirks.md#crm-record-types-and-buyer-eligibility","terms":["CrmContact","Customer","Buyer Excel","isBuyer","SALES_CUSTOMER_STATUSES","CUSTOMER_STATUS_OPTIONS"],"bindings":[],"includes":["Customer names customer records and CrmContact names all contacts, including triage. Buyer Excel uses isBuyer and SALES_CUSTOMER_STATUSES at export and import. CUSTOMER_STATUS_OPTIONS supplies all four statuses in the Customers page picker."],"excludes":[],"exception_to":[],"supersedes":["popcrm-web.legacy-buyer-type"]} -->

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
`crm_department` by the row's selected customer (`idOf(d.customer) === accountId`),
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
send the current customer (`customer`) whenever editing relationship-owned fields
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
loaded segment. `api.crm_contact_list` serves generic and scoped contact reads.
Segment failures surface on the page. If Contacts are zero, test the exact authenticated REST pages and check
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
recheck marker; changing it strands earlier skipped mail.

A message is linked to a program by PO number, then sales-order number, then the full program name in the subject as whole words, with exactly one open match. Names with fewer than two words of three or more letters never match by name. Archived programs never match. A program with no stage counts as open. The match never judges the sender.

Evidence: workers/route-email.test.mjs

<!-- kb-decision {"id":"popcrm-web.email-program-match-how-an-email-is-linked-to-a-program","kind":"incident","scope":"email-program-match","authority":"application","date":"2026-12-31","status":"settled","source":"docs/quirks.md#email-routing-starts-with-domain-routing-2026-10-28","terms":["program match","archived program","matchOpportunity"],"bindings":[],"includes":["A message is linked to a program by PO number, then sales-order number, then the full program name in the subject as whole words, with exactly one open match. Names with fewer than two words of three or more letters never match by name. Archived programs never match. A program with no stage counts as open. The match never judges the sender."],"excludes":[],"exception_to":[],"supersedes":[]} -->

### Email text files a message only for a known sender (2026-12-31)

What changed:
`routeEmail` finds matches in a message's text: a quoted address, an order
number, a subject name or history, or the AI's reading. They file the message
only when `sender` is staff (exactly the internal domain), at a domain of that
customer, or a contact linked to that customer. For anyone else the match is
returned as `route.suggestion`, never as `retailer` or `opportunity`, and saved
in the `suggested_*` and `suggestion_*` columns of `crm.email_message`. The
routing status keeps its meaning: a suggested message is not filed. A program
found in the subject follows the same rule. A customer domain among the
participants still files the customer as before.

A person accepts or rejects suggestions on the Email Routing **Suggestions**
tab; anyone who may route email may decide. `reroute` never repeats an open or
rejected suggestion, never touches `MANUAL` mail, and never removes an earlier
filing.

Email HTML is reduced to text and capped (`workers/lib/message-text.mjs`) before
matching. Meetings have no sender, arrive as plain text, and are matched as
before. AI prompts receive emails as `quotedEmails`, marked as quoted data.

Future sessions should:
Keep the sender check in `routeEmail`; `matchOpportunity` only finds. Pass
`sender` from every email caller: a missing sender counts as unknown.

### Manual email routing survives the 6-hourly reroute sweep (2026-11-18)

What changed:
A person's assignment on an email is final. The reroute and ignore-rule sweeps
leave every row whose `routing_method` is `MANUAL` untouched. Every reroute write
is a compare-and-set gated on the routing status, method and company that were read
(`.select('id')`), so an edit made while the job is running is left alone and
counted as `changed underneath` in the run's final log line instead of being
overwritten from a stale snapshot.

Why:
The sweep treated a same-priority company swap as an improvement, so the
deterministic answer could replace a manual assignment on the next run, and the
unconditional `.eq('id')` update could overwrite a concurrent edit
(full-codebase audit 2026-11-18, issue #36).

Future sessions should:
Preserve the entire `MANUAL` row and compare the last-read routing status,
method and company before writing. The protection depends on the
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
auto-routing: `findDepartment` in `workers/routing/match.mjs` assigns a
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
([issue 178](https://github.com/u2giants/popcrm-web/issues/178)). Since that issue
was fixed, a timer job
[finds the others](deployment.md#meetings-that-fireflies-does-not-send).

Future sessions should:
A missing meeting is often correct: only some people's meetings go in. Check who
owns it against the [setting](configuration.md#whose-meetings-go-into-the-crm),
look under **Meetings → Unsure**, and look for `fireflies_meeting_refused`,
`fireflies_meeting_not_kept` and `fireflies_meetings_missing` in the logs. Then check CRM row dates, the logs of `popcrm-worker` in Coolify,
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
On 2026-06-26, the active CRM host workers moved into this repo. The
[worker guide](../workers/README.md#worker-modules) lists the CLI and modules.
The [five scheduled jobs](deployment.md#host-workers) use the exact released
`ghcr.io/u2giants/popcrm-worker` image running in the Coolify app `popcrm-worker`.
Ansible's `popcrm_worker_jobs` role owns the service units and launcher.
This repo owns the [timers](../systemd/README.md) and worker source.

Why:
The CRM backend source of truth is Supabase.com and canonical schema/docs live in
`/worksp/shared-db`. Retiring an old backend must not affect Outlook ingest,
reroute, contact sync, summaries, ignore-rule sweeps, opportunity chat, or
Fireflies ingestion.

Future sessions should:
Keep `/home/ai/.crm-worker.env` out of git. It must include `SUPABASE_URL` and
`SUPABASE_SECRET_KEY`. Do not put server keys in Vite/browser config.
After changing worker code, run `node --check workers/crm-worker-supabase.mjs`
and relevant one-shot systemd smoke tests. Unknown domains must continue to go
through `crm.record_ingested_domain(...)`, not direct `core.customer` inserts.

To test routing independently, create a runtime with an injected client and pass
it to the routing functions in `workers/routing/route-email.mjs` or
`workers/routing/match.mjs`. Reference data is cached per runtime for 60 seconds.

Evidence: workers/routing/route-email.mjs

<!-- kb-decision {"id":"popcrm-web.worker-runtime-routing-worker-runtime-and-routing-boundaries","kind":"incident","scope":"worker-runtime-routing","authority":"application","date":"2026-12-31","status":"superseded","source":"docs/quirks.md#crm-host-workers-live-in-this-repo","terms":["worker runtime","routeEmail","matchOpportunity","cachedReference","fetchAllRows"],"bindings":[],"includes":["The worker entry point keeps the existing CLI and routing exports. To test routing independently, create a runtime with an injected client and call workers/routing/route-email.mjs or workers/routing/match.mjs with that runtime. Reference data is cached per runtime for 60 seconds, and full-table reads use id-based paging from workers/lib/database.mjs."],"excludes":[],"exception_to":[],"supersedes":[]} -->

The CRM worker entry point only dispatches commands. Worker modules receive an explicit runtime with its own Supabase clients, settings, routing reference cache, and AI state. Reference reads are cached for 60 seconds per runtime and full-table reads use keyset paging.

Evidence: workers/runtime.test.mjs

<!-- kb-decision {"id":"popcrm-web.worker-runtime-routing-worker-runtime-isolation","kind":"incident","scope":"worker-runtime-routing","authority":"application","date":"2026-12-31","status":"settled","source":"docs/quirks.md#crm-host-workers-live-in-this-repo","terms":["worker runtime","routeEmail","matchOpportunity","cachedReference","fetchAllRows"],"bindings":[],"includes":["The CRM worker entry point only dispatches commands. Worker modules receive an explicit runtime with its own Supabase clients, settings, routing reference cache, and AI state. Reference reads are cached for 60 seconds per runtime and full-table reads use keyset paging."],"excludes":[],"exception_to":[],"supersedes":["popcrm-web.worker-runtime-routing-worker-runtime-and-routing-boundaries"]} -->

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

Sign-in, app access and mailbox reading are set up separately, and missing one fails
quietly. `OUTLOOK_GATED` is an interim stand-in, not a rule that internal email stays
out of the CRM. Full text:
[Adding a salesperson](configuration.md#adding-a-salesperson-three-separate-grants).

### A parent and its banner share one email domain but stay separate customers

Looks like:
Two customers on one email domain is a duplicate to be merged.

Actually:
Separate Customers can share one email domain. Follow the [company rule for
shared-domain email](https://github.com/popcre/shared-db/blob/main/docs/business-rules/email-capture-and-program-linkage.md#routing-email-on-a-shared-customer-domain).

The domain holder retains its unique Customer domain. The other Customer
carries that domain as a routing alias. Both need Active Customer or Potential
Customer status for automatic email routing. The worker uses a shared-domain
list to identify cases where a domain match is insufficient, including
subdomains. The list contains domains only. Customer names, relationships and
Programs come from their existing CRM records.

For new mail, the worker uses an exact company display label from an actual
participant, a Buyer relationship with a verified department at that Customer,
or an exact Program reference. A conflicting match stays unassigned in Email
Routing under **Needs company**. A shared domain found only in quoted text
cannot cause a company assignment. Subject history, fuzzy matching and AI do not
resolve shared-domain ambiguity or supply a Program.

Stored messages lack the original Outlook display names. The scheduled recheck
preserves historical messages identified by their retained addresses or
existing shared-domain Customer assignment. It preserves manually edited rows
and messages already flagged for shared-domain review. Correcting historical
assignments requires checking original evidence and privately exporting the
old values first.

Contact sync uses the unique Customer domain to identify the domain holder.
The company-wide link it creates is excluded from the Buyer evidence used for
shared-domain routing.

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

For another verified parent and banner, keep both Customer records and
register their shared domain after setting the direct domain and routing alias.
Verify with `workers/shared-domain-rules.test.mjs`.

Reroute and ignore-rule writes compare the saved routing method with the method read before classification. A concurrent manual save wins even when the Customer and routing status stay the same.

Evidence: workers/worker-foundation.test.mjs

<!-- kb-decision {"id":"popcrm-web.shared-domain-manual-edit-protection-concurrent-manual-routing-edits","kind":"incident","scope":"shared-domain-manual-edit-protection","authority":"application","date":"2026-12-27","status":"settled","source":"docs/quirks.md#a-parent-and-its-banner-share-one-email-domain-but-stay-separate-customers","terms":["shared-domain email","reroute","manual assignment","concurrent manual edit"],"bindings":[],"includes":["Reroute and ignore-rule writes compare the saved routing method with the method read before classification. A concurrent manual save wins even when the Customer and routing status stay the same."],"excludes":[],"exception_to":[],"supersedes":[]} -->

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
Use `fetchAllRows` from `workers/lib/database.mjs` for every full-table worker
read. It pages by **keyset** (`.order(id).gt(id, last).limit(n)`), not offset: `reroute` and
`applyIgnoreRules` update the very rows their own filter selects, and under
offset paging each committed update shifts later rows up one offset, so the job
skips exactly as many rows as it just changed. `ROW_PAGE_SIZE` stays below the
server ceiling so a short page always means end-of-table, never a silent
server-side truncation.

Fixing the cap made the batch jobs much bigger, and two things had to follow.
`reroute` now walks ~12.8k messages instead of ~1k and blew through its 30-minute
`TimeoutStartSec` mid-run (now 3h in Ansible's `popcrm_worker_jobs` role). And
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

There are no old Twenty logo files to find. Keep both layers: the token domain, and the
full logo (CRM override first, then PLM import). Never write CRM uploads into
`plm.customer_import`. Full text: [Customer logos](architecture.md#customer-logos).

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

If one person sees no records, or Microsoft sign-in returns "Database error saving
new user", check that person's `app.profile.auth_user_id` link and `app.app_access`
row for `crm` before debugging filters or rerunning imports. Full write-up:
[critical incidents](critical-incidents.md#2026-06-22-supabase-profile-links-control-whether-signed-in-users-see-crm-rows).

### Admin impersonation is a frontend "view as", not a data-layer switch

The admin's own session still authorizes every request; only the shown identity and
role-gated screens change. Do not add a real session switch. Full text:
[Admin impersonation](architecture.md#admin-impersonation).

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

Keep resize handles inside header cells (`right-0`), tables `min-w-full`, and wide
table pages full-width. Check a suspicious scrollbar by comparing `clientWidth` with
`scrollWidth`, not by eye. Full write-up:
[critical incidents](critical-incidents.md#2026-06-30-datatable-horizontal-scroll-can-be-caused-by-header-resize-handles).

### A drag-copy over several rows is a bulk edit

Changed 2026-12-24 (issue #115).

In DataTable a drag-copy that changes two or more rows saves like a bulk edit: six rows at a time through writeRows, marked bulk, with one summary, failed rows left selected, and no sender sweep on Email Routing. A drag-copy that changes one row stays an ordinary single edit, so a department copied to one message still carries over to that sender's other unassigned mail. Closing the table during a drag saves nothing.

Evidence: src/components/app/DataTable.fill.test.tsx

<!-- kb-decision {"id":"popcrm-web.table-drag-copy-bulk-a-drag-copy-over-several-rows-is-a-bulk-edit","kind":"incident","scope":"table-drag-copy-bulk","authority":"application","date":"2026-12-24","status":"settled","source":"docs/quirks.md#a-drag-copy-over-several-rows-is-a-bulk-edit","terms":["drag-copy","fill handle","bulk edit","writeRows","sender sweep"],"bindings":[],"includes":["In DataTable a drag-copy that changes two or more rows saves like a bulk edit: six rows at a time through writeRows, marked bulk, with one summary, failed rows left selected, and no sender sweep on Email Routing. A drag-copy that changes one row stays an ordinary single edit, so a department copied to one message still carries over to that sender's other unassigned mail. Closing the table during a drag saves nothing."],"excludes":[],"exception_to":[],"supersedes":[]} -->

Replaced 2026-12-25 by the last paragraph of this section (issue #104).

Bulk edits, many-row drag-copies, the Departments import and the Email Routing sender sweep run inside runBatch (src/features/crm/cacheMap.ts), so each list refreshes once when the job ends, even if rows fail. Until the last job ends, or for 30 seconds, refreshAfter and refreshAfterLiveChange wait, for every kind of record; refreshEverything does not. A page passing onCellEdit to DataTable must also pass runBatch as runBulk, or each saved row reloads the lists. Live updates then reload them once more.

Evidence: src/features/crm/cacheMap.test.ts

<!-- kb-decision {"id":"popcrm-web.grouped-list-refresh-many-saves-at-once-refresh-the-lists-once","kind":"rule","scope":"grouped-list-refresh","authority":"application","date":"2026-12-25","status":"superseded","source":"docs/quirks.md#a-drag-copy-over-several-rows-is-a-bulk-edit","terms":["bulk edit","runBatch","runBulk","grouped refresh","reload after each row"],"bindings":[],"includes":["Bulk edits, many-row drag-copies, the Departments import and the Email Routing sender sweep run inside runBatch (src/features/crm/cacheMap.ts), so each list refreshes once when the job ends, even if rows fail. Until the last job ends, or for 30 seconds, refreshAfter and refreshAfterLiveChange wait, for every kind of record; refreshEverything does not. A page passing onCellEdit to DataTable must also pass runBatch as runBulk, or each saved row reloads the lists. Live updates then reload them once more."],"excludes":[],"exception_to":[],"supersedes":[]} -->

In DataTable, drag-copy and its keyboard version write a value only to rows whose own choices include it, or to any row of a column that accepts typed values. An empty value is copied only where the row offers an empty choice. Other rows are left alone and one message gives the number skipped, so one customer's department, program or contact cannot land on another customer's row.

Evidence: src/components/app/DataTable.fill.test.tsx

<!-- kb-decision {"id":"popcrm-web.table-drag-copy-choices-drag-copy-writes-only-choices-the-row-offers","kind":"incident","scope":"table-drag-copy-choices","authority":"application","date":"2026-12-25","status":"settled","source":"docs/quirks.md#a-drag-copy-over-several-rows-is-a-bulk-edit","terms":["drag-copy","fill handle","skipped rows","editOptions"],"bindings":[],"includes":["In DataTable, drag-copy and its keyboard version write a value only to rows whose own choices include it, or to any row of a column that accepts typed values. An empty value is copied only where the row offers an empty choice. Other rows are left alone and one message gives the number skipped, so one customer's department, program or contact cannot land on another customer's row."],"excludes":[],"exception_to":[],"supersedes":[]} -->

Bulk edits, many-row drag-copies and the Departments import run inside runBatch (src/features/crm/cacheMap.ts), so each list refreshes once when the job ends, even if rows fail. Until the last job ends, or for 30 seconds, refreshAfter and refreshAfterLiveChange wait, for every kind of record; refreshEverything does not. A page passing onCellEdit to DataTable must also pass runBatch as runBulk, or each saved row reloads the lists. Live updates then reload them once more.

Evidence: src/features/crm/cacheMap.test.ts

<!-- kb-decision {"id":"popcrm-web.grouped-list-refresh-bulk-saves-refresh-each-list-once","kind":"incident","scope":"grouped-list-refresh","authority":"application","date":"2026-12-25","status":"settled","source":"docs/quirks.md#a-drag-copy-over-several-rows-is-a-bulk-edit","terms":["bulk edit","runBatch","runBulk","grouped refresh","reload after each row"],"bindings":[],"includes":["Bulk edits, many-row drag-copies and the Departments import run inside runBatch (src/features/crm/cacheMap.ts), so each list refreshes once when the job ends, even if rows fail. Until the last job ends, or for 30 seconds, refreshAfter and refreshAfterLiveChange wait, for every kind of record; refreshEverything does not. A page passing onCellEdit to DataTable must also pass runBatch as runBulk, or each saved row reloads the lists. Live updates then reload them once more."],"excludes":[],"exception_to":[],"supersedes":["popcrm-web.grouped-list-refresh-many-saves-at-once-refresh-the-lists-once"]} -->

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

Access roles differ per action: adding and changing customers and contacts,
merging contacts, and marking contacts defunct need administrator, sales or
sales assistant (`src/features/crm/customerEditRights.ts`, and the same check in
the database); contact archive needs administrator or sales; creating or changing
a department, and program create/archive/stage, allow administrator, sales, sales
assistant or licensing; other direct program edits and customer archive allow
administrator, sales or licensing. Deleting a department and renaming a division
need administrator.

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

Contact sync never writes a stored email domain that belongs to an active or potential customer, so its email total and "Last seen" stay old. The screens that show that date hide those domains (issue #217).

Evidence: workers/jobs/contact-sync.mjs

<!-- kb-decision {"id":"popcrm-web.contact-sync-customer-domains-contact-sync-skips-customer-domains","kind":"incident","scope":"contact-sync-customer-domains","authority":"application","date":"2026-12-27","status":"settled","source":"docs/quirks.md#ingested-domain-email_count-is-pinned-by-contact-sync-2026-11-08","terms":["last seen","customer domain","contact sync"],"bindings":[],"includes":["Contact sync never writes a stored email domain that belongs to an active or potential customer, so its email total and \"Last seen\" stay old. The screens that show that date hide those domains (issue #217)."],"excludes":[],"exception_to":[],"supersedes":[]} -->
