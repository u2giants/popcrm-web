---
summary: System design of the SPA: Vite/React shell, page-scoped loading, refresh map, Supabase api.* contracts, workers, auth and impersonation.
kind: living
status: current
read-when: changing data flow, app structure, auth, or Supabase read/write contracts
---
# Architecture — popcrm-web

`popcrm-web` is a static React SPA for POP CRM.

```txt
Browser
  -> https://crm.designflow.app
  -> popcrm-web nginx container
  -> React/Vite SPA
  -> Supabase JS client
  -> https://qsllyeztdwjgirsysgai.supabase.co
  -> shared Supabase/Postgres backend
```

Fireflies integration is handled by a separate worker endpoint:

```txt
Fireflies
  -> https://crm-fireflies.designflow.app/s/fireflies-webhook
  -> popcrm-worker container (Coolify)
  -> Supabase CRM tables
```

Important operational note: the Fireflies `/health` endpoint only proves the
webhook server is up. It does not prove Fireflies is delivering webhook events.
On 2026-06-14, the CRM backend had 27 `crm_meeting_note` rows with latest meeting
date `2026-04-14`, while the Fireflies API listed newer transcripts through
`2026-06-11` and worker/proxy logs showed no recent webhook deliveries. Verify
stale ingestion from CRM row dates, worker/proxy logs, and the Fireflies
dashboard webhook configuration.

The frontend has no database and stores no CRM data locally. It uses Supabase
Auth in the browser, then loads the user's CRM profile with
`api.current_user_profile()`.

When a signed-out visitor opens a CRM link, the sign-in screen stays at that
URL. Microsoft returns to the registered app root. CRM keeps the original
destination in the same browser tab across that round trip, then restores its
path, query, and fragment once after authentication. Email sign-in stays on the
requested page throughout.

That profile load runs on mount, sign-in, sign-out, token refresh and user
update, so several are routinely in flight at once and the network does not
preserve their order. `src/auth/refreshGate.ts` decides which result may be
applied: only the newest refresh, and only if the session user it was fetched
for is still the current session user. Sign-out and provider unmount reject
everything already in flight synchronously, so a slow response cannot restore a
signed-out or previous user. The gate is a plain object with no React or
Supabase dependency, so the ordering rules are tested directly in
`src/auth/refreshGate.test.ts` rather than through a rendered provider.

If `api.current_user_profile()` fails while the session is still valid, and a
profile was already loaded for the same sign-in, that profile is kept and one
retry runs about two seconds later (issue #126). The comparison uses the sign-in
id (`auth_user_id`), never the CRM profile id, which is a different value. A
different person, or anyone after a sign-out, never inherits a held profile.

Loaded CRM lists live in one query store for the life of the tab.
`src/auth/PersonData.tsx` empties it when the sign-in id changes to another
person or to none (issue #139): it takes the screens down, cancels running
requests, clears the store, then shows the app again. It follows the sign-in id,
not `realUser.id`, because a failed profile check can change the latter for the
same person. "View as" does not clear anything, because the data is the same.

With no profile held, the user stays signed in on their auth identity alone. That
is deliberate, but it is
logged rather than swallowed: a degraded profile means role-gated UI disappears
and RLS returns empty rows, which on screen is indistinguishable from having no
data. Impersonation is admin-only, and is erased outright when the real account
is not an administrator, so a later re-grant of admin cannot resurrect one.

Opportunity Chat is hosted by the service-role worker, so it independently
verifies the bearer token with Supabase Auth and resolves
`api.current_user_profile()` using that user's JWT. The endpoint reaches
service-role CRM reads only for an active profile with unrevoked CRM access or
the administrator role. It does not trust browser-supplied role/access claims,
and unauthorized requests cannot reveal whether an opportunity exists.

Outlook ingestion uses Microsoft Graph mail delta pages. On first use it walks
the inbox delta stream to completion. On later runs it resumes from one opaque
cursor held by the CRM-owned `crm.worker_delta_cursor` contract. The worker
processes every returned message before it saves the final delta link, and the
save presents the version returned by `crm.load_worker_delta_cursor(...)` so a
stale concurrent worker cannot overwrite newer progress. One check on the
indexed pair `external_source` + `external_id` makes replay safe; the unindexed
`outlook_message_id` is written but never searched. Outlook gives a message a new
id when it changes folder, so a second check on `source_mailbox` +
`internet_message_id` finds a moved message, and its one record takes the new
id. Tombstones are acknowledged
without deleting the retained CRM email record. A page, message, or cursor-save
failure exits non-zero while preserving the prior cursor.

Every Graph next/delta link must be HTTPS on exactly `graph.microsoft.com`.
Links are never logged. An invalidated cursor may trigger only the configured,
bounded full-inbox rebuild and is announced loudly; the worker never falls back
silently to a newest-message window.

## Data loading

Data loading is page-scoped through TanStack Query hooks in
`src/features/crm/queries.ts`. The app no longer bootstraps every CRM collection
on mount. Until a screen has real server-side pagination/search/filtering plus
true aggregate counts, list queries must load the full relevant dataset through
the paged helpers in `api/client.ts`. A 2026-06-22 TanStack Query refactor briefly used
hard-coded 50/100/300 row limits and made production screens look empty even
though data was intact. Page-scoped is fine; arbitrary partial slices are not.
High-change surfaces such as Email Routing, Tasks, Meetings, and Notes also use
conservative background refetch intervals. The Email Routing list and counts poll
every 5 minutes only while the live service confirms it is sending database
changes, and every 45 seconds otherwise (`liveUpdates.ts`, issue #124).

A change to a few contacts does not reload the full contact lists (issue #105).
`contactLists.ts` reads up to 50 changed contacts by id, with the newest archived
ids, and puts them into, moves them between or takes them out of the loaded lists.
Above 50, after a failed read, or when a live message does not say which contact
changed, the lists reload in full. A deleted link never says: its message holds
only the link's own id, and a merge announces a different contact with it. Archiving is not announced to other browsers,
so they take the contact out at the next contact change or normal reload.

Reads in `src/features/crm/api/` go through browser-safe `api.crm_*` views.
Core customer/contact writes use guarded RPCs (`api.crm_update_customer`,
`api.crm_update_contact`); CRM-owned rows write to `crm.*` tables or narrower RPCs.
Write operations use mutation hooks in `queries.ts`, with optimistic query-cache
updates where the UI already had instant behavior.

What refreshes after a change is decided in one place,
`src/features/crm/cacheMap.ts` (issue #103). `AFFECTED_BY` names, for each kind
of record, every list that shows it, including lists that show only its name.
Save hooks call `refreshAfter(queryClient, 'email')`, and realtime uses the same
map, so never refresh a list by hand. Every list's cache address is in
`queryKeys.ts`; a new list fails `cacheMap.test.ts` until it is in the map or on
the explained exception list. Lists on screen reload at once, others when next
opened. The full contact lists are too large to reload because a customer or
department was renamed: `showInContactLists` writes the saved values into them
and they load when next opened. Merges, imports, and adding or archiving a
customer use `refreshEverything`.

Every instant edit goes through `optimisticUpdate`
(`src/features/crm/optimisticUpdate.ts`), called from the hook's `onMutate`; pages
never edit cached lists for a save themselves. It pauses running loads, changes
only lists that have loaded (an unopened list must keep loading, not look empty),
and returns the undo for `onError`. The undo restores every field the edit
changed, except a field that has since been edited or refreshed. Contacts and
Meetings pass the hook an optional `display` patch, so a cell shows a linked
record's name while only its id is saved. Refreshing stays in `onSettled`, which
must cover every list prefix passed to the helper, because paused loads start
again only then. Deletes are never shown before the server confirms them.


Contact writes have one extra wrinkle: CRM relationship attributes
(`department`, `contact_type`, `scope`) live on `core.contact_company`, not
`core.contact`. The frontend must send the current customer when editing those
fields so `api.crm_update_contact` can target the correct relationship row. The
2026-06-23 migration
`shared-db/supabase/migrations/20260623024500_crm_update_contact_clear_relationship_fields.sql`
adds explicit `p_clear_*` flags because `null` alone is ambiguous in RPC calls
and the old `coalesce` semantics could not clear values. Until that migration is
confirmed applied everywhere, `updateBuyer` keeps a fallback call using the old
RPC argument shape.

Defunct contacts (2026-11-05) live in `crm.contact_ext` (popcre/shared-db PRs
5767, 5774, 5781): a row with a non-null `defunct_reason` means defunct; deleting
the row marks the contact current again. The owner wants one plain "Defunct"
state, so the app always stores `defunct_reason = 'quit'` and never shows the
reason. Only `administrator` and `sales` may write (database policy, mirrored by
hiding the controls in `ContactDrawer`); every CRM user can read. Only the
Contacts list shows the status and the "Hide defunct" toggle so far.

Browser failures go through `src/lib/report.ts`, which cleans them before they
leave the browser. Use `logError(area, error)` for a failure you handle. If the
text you throw names a customer, contact or other record, throw
`PrivateMessageError` instead of `Error`: staff still see the text and the report
leaves it out.

Realtime lives in `src/features/crm/realtime.ts`. It listens for base-table
changes, groups bursts, and refreshes the lists `cacheMap.ts` gives for that kind
of record, so the app reloads browser-safe `api.crm_*` views instead of rendering
raw realtime rows. The one value taken from a realtime row is a department's new
name, for open contact lists. A contact change reloads only the contact lists and
counts; its other lists wait until next opened. `core.customer` sends no realtime
changes, so a customer renamed by someone else shows after a later refresh.
Supabase publication/RLS enablement is shared-db
work and must follow `shared-db/AGENTS.md`.

Contacts are intentionally special after the 2026-06-22 incidents. The frontend
uses `api.crm_contact_segment_list` for the Cust Contacts, Dept. Contacts, and
Triage tabs, and `api.crm_contact_segment_counts` for tab counts. The All tab
uses the same segmented view without a segment filter, but it is lazy-loaded only
after the user opens All. Do not reintroduce PostgREST `order('name')` or
server-side `company_customer_status` filters for contact reads: the previous
`security_invoker` view plus derived-field ordering/filtering timed out on the
third paged browser request and made Contacts show all zeroes. The durable
database fix is
`shared-db/supabase/migrations/20260622043000_crm_contact_segments.sql`, which
preserves `api.crm_contact_list`, adds the explicit `app.has_app_access('crm')`
guard, and exposes the server-computed segment/count contracts.

One full copy of the contact list exists in the browser at most (#120):
`useAllContactsQuery`, shared by the Contacts All tab and every contact picker.
It is about 9,000 people in ten requests, so use it only where any contact may be
chosen, and never hold a page back for it: Meetings shows its table first and its
contact picker says it is loading. When the address, customer or department is
known, use `useContactsByEmailQuery`, `useContactsForCustomerQuery` or
`useContactsForDepartmentQuery`. The email lookup is plain equality on the
lowercased address, because every contact write stores addresses lowercase.
`api.crm_contact_segment_list` is `api.crm_contact_list` plus a group column with
no extra filter, so both return the same people.

Each CRM page loads its own lists through separate hooks, so one failing list shows its own error and never blanks the app.

Evidence: src/features/crm/queries.ts

<!-- kb-decision {"id":"popcrm-web.bootstrap-all-settled-one-failing-list-never-blanks-the-app","kind":"incident","scope":"bootstrap-all-settled","authority":"application","date":"2026-12-24","status":"settled","source":"docs/architecture.md#data-loading","terms":["one failing list","page-scoped loading","bootstrap all settled"],"bindings":[],"includes":["Each CRM page loads its own lists through separate hooks, so one failing list shows its own error and never blanks the app."],"excludes":[],"exception_to":[],"supersedes":["popcrm-web.bootstrap-all-settled-bootstrap-loader-tolerates-a-failing-collection"]} -->

Which lists refresh after a change is decided only in src/features/crm/cacheMap.ts, used by save hooks and realtime.

Evidence: src/features/crm/cacheMap.test.ts

<!-- kb-decision {"id":"popcrm-web.refresh-map-refresh-map","kind":"incident","scope":"refresh-map","authority":"application","date":"2026-12-24","status":"settled","source":"docs/architecture.md#data-loading","terms":["refresh map","stale list after a change","cacheMap"],"bindings":[],"includes":["Which lists refresh after a change is decided only in src/features/crm/cacheMap.ts, used by save hooks and realtime."],"excludes":[],"exception_to":[],"supersedes":[]} -->

Routing a sender's backlog, renaming a division and deleting a department are each one database command (api.crm_route_sender_backlog, api.crm_rename_division, api.crm_delete_department): each finishes completely or changes nothing. A change that must cover many records together gets a command in shared-db, never a loop of saves in the browser. The delete command refuses a department in use with code 23503 and the counts as JSON in details.

Evidence: src/features/crm/api/

<!-- kb-decision {"id":"popcrm-web.all-or-none-changes-changes-to-many-records-are-one-command","kind":"incident","scope":"all-or-none-changes","authority":"application","date":"2026-12-25","status":"settled","source":"docs/architecture.md#data-loading","terms":["atomic change","sender backlog","division rename","department delete","all or none"],"bindings":[],"includes":["Routing a sender's backlog, renaming a division and deleting a department are each one database command (api.crm_route_sender_backlog, api.crm_rename_division, api.crm_delete_department): each finishes completely or changes nothing. A change that must cover many records together gets a command in shared-db, never a loop of saves in the browser. The delete command refuses a department in use with code 23503 and the counts as JSON in details."],"excludes":[],"exception_to":[],"supersedes":[]} -->

Data Admin mounts each tool when first opened and keeps visited forms mounted so unsaved input survives tab switches. Opening Logos or Divisions does not request the full contact list. Contact Values and the Departments primary contact picker load that list when needed.

Evidence: src/features/crm/pages/DataAdminIsolation.test.tsx

<!-- kb-decision {"id":"popcrm-web.data-admin-tool-loading-data-admin-tool-loading","kind":"incident","scope":"data-admin-tool-loading","authority":"application","date":"2026-12-28","status":"settled","source":"docs/architecture.md#data-loading","terms":["data admin","tab loading","contact list","unsaved form"],"bindings":[],"includes":["Contact Values reads the full contact list when opened","Departments reads contacts when needed for the primary contact picker"],"excludes":["Logos and Divisions do not request the full contact list","Unvisited tools do not start their queries"],"exception_to":[],"supersedes":[]} -->

Production and preview website builds send cleaned failure reports to the CRM worker at `/s/client-error`. Local development keeps reporting disabled.

Evidence: src/lib/report.ts

<!-- kb-decision {"id":"popcrm-web.crm-client-error-reporting-crm-browser-error-reporting","kind":"incident","scope":"crm-client-error-reporting","authority":"application","date":"2026-12-30","status":"settled","source":"docs/architecture.md#data-loading","terms":["client error","CRM worker","failure report"],"bindings":[],"includes":["Production and preview website builds send cleaned failure reports to the CRM worker at `/s/client-error`. Local development keeps reporting disabled."],"excludes":[],"exception_to":[],"supersedes":[]} -->

CRM view adapters and typed RPCs use the committed generated Supabase contracts. Refresh those contracts before compiling against a changed schema. RPCs whose SQL return type is JSON expose no generated field names, so their payloads are narrowed at runtime.

Evidence: src/features/crm/api/client.ts

<!-- kb-decision {"id":"popcrm-web.crm-database-column-checking-crm-database-column-checking","kind":"incident","scope":"crm-database-column-checking","authority":"application","date":"2026-12-30","status":"settled","source":"docs/architecture.md#data-loading","terms":["CRM API","database types","schema change","RPC"],"bindings":[],"includes":["CRM view adapters and typed RPCs use the committed generated Supabase contracts. Refresh those contracts before compiling against a changed schema. RPCs whose SQL return type is JSON expose no generated field names, so their payloads are narrowed at runtime."],"excludes":[],"exception_to":[],"supersedes":[]} -->

## Data model: customer vs. company vs. ingested domain

The CRM works with three different things that are easy to conflate. They are
not the same and they do not live in the same place. "Company" is not a useful
bucket: factories and licensors are companies too, and those live in
`core.factory` / `core.licensor`.

| Concept | What it is | Storage | Visible to other apps? |
|---|---|---|---|
| Ingested domain | A domain that appeared in ingested email. This is the CRM triage inbox, not a relationship. | `crm.ingested_domain` | No. CRM-private. |
| Potential customer | A company POP is tracking but has not yet done business with. | `core.customer`, `is_potential = true` | Yes. |
| Active customer | A company POP has done business with. The authoritative source is PLM/ERP. | `core.customer`, `is_potential = false` plus a `designflow_plm`/`coldlion` source ref | Yes. |

The Customers page follows this split. **Customers** must read actual customer
rows from customer-scoped API contracts; **Triage** reads
`api.crm_ingested_domain_list` and shows domain evidence only. A domain never
becomes a `core.customer` row: shared-db migration `20260629034600` dropped
`crm.promote_ingested_domain(...)` and the `promoted_customer_id` column, so the
Triage Promote button is permanently disabled. Use `is_potential` for the factual "have we done business with
them" signal, and keep `customer_status` as the CRM workflow/status axis.

Naming rule: active CRM code should use `api.crm_customer_list`,
`api.crm_customer_overview`, and `api.crm_update_customer`. Legacy
`api.crm_account_list` / `api.crm_update_account` objects are compatibility names
only until the production rollout is verified and the final drop migration can
remove them. New shared customer reads should use `api.customer_list` or a
CRM-specific `api.crm_customer_*` view, and no screen should use an "all accounts"
path as a proxy for customers. Ingested domains must stay in
`crm.ingested_domain`; they are never promoted or linked to a Customer.

Lifecycle:

```txt
crm.ingested_domain (email evidence only; no Customer path)

core.customer (potential) -> core.customer (active, same row after ERP confirmation)
```

The shared hub was hard-renamed from `core.company` to `core.customer` without a
compatibility view. The CRM frontend reads through unchanged `api.*` views/RPCs,
so runtime behavior is shielded from the table rename, but generated
`src/lib/database.types.ts` must be regenerated after the migrated schema is the
target.

## Key modules

| Module | Purpose |
|---|---|
| `src/auth/auth.tsx` | Supabase Auth session plus CRM profile state |
| `src/lib/supabase.ts` | Supabase JS client and Microsoft/Azure OAuth helper |
| `src/lib/database.types.ts` | Generated Supabase schema types |
| `src/lib/types.ts` | Frontend domain types/adapters used by components |
| `src/features/crm/api/` | All Supabase view/RPC/table reads and writes |
| `src/features/crm/queries.ts` | TanStack Query keys, full/segmented read hooks, mutation hooks, Fireflies health query |
| `src/features/crm/realtime.ts` | Refreshes lists after a change by anyone, using `cacheMap.ts`. Reports a lost connection once and reloads open lists when it returns |
| `src/lib/report.ts` | Cleans browser failures and sends them to the maintainers. What a report may contain is decided in `shared/crm-rules/error-report.mjs`, which the receiving worker applies again |
| `src/features/crm/constants.ts` | Enums, stage lists, tone/status helpers |
| `src/lib/format.ts` and `src/lib/uniqueValues.ts` | General labels, dates, initials, and filter options |
| `src/features/crm/format.ts` | CRM label overrides, relation names, and estimate amounts |
| `src/features/crm/customerStatus.ts` and `src/features/crm/customerOptions.ts` | Customer classification, picker eligibility, stored domains, and customer options |
| `src/features/crm/contactTitles.ts` | Contact-title lists and options |
| `shared/crm-rules/domains.mjs` | Domain and alias parsing for the frontend and email worker |
| `src/features/crm/useRecordSelection.ts` | URL-param-backed record selection (deep links). A linked record outside the loaded rows is read by id, or by loading the full list again; `RecordLinkNotice` says when it is gone or could not load (issue #130) |
| `src/app/AppLayout.tsx`, `src/app/shell/`, and `src/app/routes.tsx` | App layout, header, sidebar, global search palette, impersonation controls, and lazy routes |

## Frontend layers

Dependencies run from the app toward features, shared app components, UI
primitives, and general library code. The shell uses CRM search and health
services. The Settings page composes the CRM and admin panels. CRM and admin
never import one another, and CRM page modules are only loaded by the router
or used by tests alongside those pages.

ESLint enforces the frontend import direction for alias and relative paths. The shell lives under src/app/shell, Settings composes CRM and admin, and shared app components import neither features nor the app.

Evidence: eslint.config.js

<!-- kb-decision {"id":"popcrm-web.crm-108-frontend-layers-frontend-layers","kind":"incident","scope":"crm-108-frontend-layers","authority":"application","date":"2026-12-28","status":"settled","source":"docs/architecture.md#frontend-layers","terms":["frontend layers","layer boundaries","shared building blocks"],"bindings":[],"includes":["ESLint enforces the frontend import direction for alias and relative paths. The shell lives under src/app/shell, Settings composes CRM and admin, and shared app components import neither features nor the app."],"excludes":[],"exception_to":[],"supersedes":[]} -->

## Page components

CRM pages live in `src/features/crm/pages/`. The router loads Settings from
`src/features/settings/SettingsPage.tsx`.

| Page | Route | Notes |
|---|---|---|
| `OverviewPage` | `/` | KPI strip, email volume chart, routing donut, pipeline bar, activity panels |
| `PipelinePage` | `/pipeline` | Board (kanban by stage) + List (DataTable) toggle |
| `CustomersPage` | `/customers` | Customer tabs for real `core.customer` rows: **Customers** (default), **Unclassified**, **Not a customer**, **All**, fed by a single `useCustomerSegmentQuery('all')` read and bucketed in the browser by `segmentOf`, so every tab count equals the rows it renders. `statusOf` falls back to the hub `status`/`is_potential` when the CRM `customer_status` is empty. **Triage** is a separate ingested-domain review table over `api.crm_ingested_domain_list` with no promotion path. Customer tabs keep inline status/chain edits and `CustomerDrawer`; Triage does not render customer-only edits or drawers. `/accounts` remains a redirect-only legacy bookmark route |
| `DepartmentsPage` | `/departments` | DataTable grouped/sorted by customer. Department-name clicks open `DepartmentDrawer` with assigned contacts and programs |
| `ProgramsPage` | `/programs` | DataTable over CRM opportunities/programs + OpportunityModal |
| `ContactsPage` | `/contacts` | DataTable + ContactDrawer. Segmented tabs: **Cust Contacts** (linked to Active/Potential customer, no department), **Dept. Contacts** (linked to Active/Potential customer and department), **Triage** (not linked to a customer), **All**. Customer inline-edit choices are row-aware |
| `EmailRoutingPage` | `/email` | Segmented tabs (company/dept/program/triage/admin-only all); ignore-rules sidebar |
| `MeetingsPage` | `/meetings` | DataTable + MeetingDrawer. The **Unsure** tab (`UnsureMeetings`) lists meetings that are not in the CRM until a person says keep or leave out; it comes from the worker, not the database ([how meetings are chosen](deployment.md#meetings-that-fireflies-does-not-send)) |
| `NotesPage` | `/notes` | DataTable + NoteDrawer |
| `TasksPage` | `/tasks` | Board (kanban by status) + List (DataTable) toggle |
| `ApprovalsPage` | `/approvals` | DataTable + ApprovalDrawer |
| `DataAdminPage` | `/data-admin` | Administrators only. Shown and routed only for the effective user (`src/auth/adminAccess.ts`); anyone else is sent to Overview and the page is not loaded |
| `SettingsPage` | `/settings` | AI model config, read-only for everyone. The not-customer rules panel and the POP Admin link are for administrators, decided on the effective user by `src/auth/adminAccess.ts` |

## Shared app components (`src/components/app/`)

| Component | Purpose |
|---|---|
| `AppPage` | Page wrapper with scroll container; `listBar` slot for the top toolbar |
| `ListBar` | One-row page header: title · count · optional inline segments · spacer · search · filters · actions; `extra` remains a deliberate second row |
| `DataTable` | Sortable table with column visibility, resize (visible separator), reorder, and optional `groupBy` row group headers. Per-column tools in the header: a persistent filter icon → checkbox **value popover** (set filter), and a quick-**search box with value autocomplete**. Optional inline editing: columns with `editOptions` render click-to-edit dropdowns and a spreadsheet **drag-to-copy** fill handle; `editOptions` may be a static array or row-aware function. Edits persist via the `onCellEdit` prop. With `selectable`, the table renders its own checkbox column (shift-click selects a range in rendered order, header box selects every filtered row) plus a **bulk bar**: pick any editable column and one value, and Apply writes it to every selected row through `onCellEdit`, skipping rows already on that value. `selectionActions` adds caller-specific buttons to that bar (e.g. Customers' Merge). `onVisibleRowsChange` reports the rendered row order (post filter/sort, all pages). Columns with `opensDetail` are the only detail-drawer triggers once any column opts in. Popovers/autocomplete use fixed positioning to escape `overflow:hidden` |
| `CustomerLogo` | Brand logo: compact tokens prefer the stored `logo_url` and fall back to logo.dev keyed on `customer.domain` (token `VITE_LOGODEV_TOKEN`); full-width logos always use `logo_url`. `logo_url` can be a CRM manual override or the PLM-imported logo, falling back to `NameAvatar` initials when no usable image exists |
| `DetailDrawer` | Side-sheet shell used by all record drawers |
| `ConfirmDeleteDialog` | Deletion confirmation used by CRM and admin |
| `MetricCard` | KPI tile with icon, value, label, optional tone/color, onClick |
| `StatusBadge` | Inline tone-keyed badge (success/danger/warning/neutral/accent) |
| `ChartDonut` | Recharts-backed donut chart with center label |
| `ChartHBar` | Horizontal bar chart for pipeline distribution |
| `ChartAreaVolume` | Area chart for email ingest vs. routed volume (12-week rolling) |
| `FilterSelect` | Dropdown multi-select for column filters in DataTable |
| `NameAvatar` | Name-hue-derived circular avatar (no image dependency) |

## Domain drawers (`src/features/crm/components/`)

Each drawer is a `DetailDrawer` with domain-specific sections. All support deep-linking via `useRecordSelection` (URL search param), and each page shows `RecordLinkNotice` for a link it cannot open.

| Drawer | Key features |
|---|---|
| `OpportunityModal` | The only program window, on the shared `Dialog`; full-screen-capable; opened from a Pipeline card or Programs row; Related activity counts (dash when unreadable); Ask AI scroll, Share clipboard, Expand toggle; composer calls `createNote` |
| `CustomerDrawer` | Logo avatar (`CustomerLogo`) in header, colored status/chain chips, contact list, opportunity list, close button footer |
| `ContactDrawer` | Related customer, opportunity list |
| `DepartmentDrawer` | Department detail panel with core fields, all contacts assigned to that department, and all programs assigned to that department |
| `EmailDrawer` | Mail-header preview band; routing fields that save through `emailRouting.ts`, the same rule as the Email Routing table; read-only method; Apply routing for everyone, and Create ignore rule for administrators only (decided on the effective user by `src/auth/adminAccess.ts`) |
| `MeetingDrawer` | Participant chips (`NameAvatar`), Fireflies transcript tile, action items checklist |
| `TaskDrawer` | Clickable status chips, overdue amber callout, assignee avatar |
| `NoteDrawer` | Source badge, action items checklist, save button |
| `ApprovalDrawer` | Stage select with color-coded status items; licensor comments with left-accent border |

## Design tokens

All color is OKLCH via CSS custom properties in `src/index.css`:

- `--chart-1` … `--chart-5` — chart palette
- `--chip-*` — status chip backgrounds/borders/foregrounds
- `--shadow-xs` / `--shadow-sm` — card shadows
- `--stage-*` — pipeline stage colors
- `color-mix(in oklch, …)` — tinted backgrounds derived from token colors

No ad-hoc hex or Tailwind palette colors in project-owned code.

## Board/list toggle pattern

`PipelinePage` and `TasksPage` both implement a board/list toggle:

- `view` state: `'board' | 'list'`
- Segmented control rendered in `ListBar`'s `actions` slot
- Board: kanban columns rendered as a grid of cards
- List: `DataTable` with full sort/filter support
- `AppPage scroll={view === 'board' ? false : true}` — board manages its own overflow

## Density toggle

`.density-compact` on `<html>`, toggled via `AppHeader` and persisted to `localStorage`. Compact mode tightens padding/font-size via Tailwind variants.

## Admin impersonation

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

## Customer logos

Looks like:
Logos might have been migrated from Twenty as uploaded files.

Actually:
Twenty's `company` table has **no logo/avatar/image column** — Twenty rendered
logos live from each company's domain via its `twenty-favicon` service. There was
nothing to migrate from Twenty. Compact token logos prefer the stored
`logo_url` when one exists (an upload is an explicit human override) and
otherwise come from `img.logo.dev` keyed on `customer.domain` (token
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
without going through Data Admin. Logo files are PNG, JPEG or WebP up to 5 MB. In
the drawer, a logo address must start with `https://` and be an image
(`src/features/crm/logoRules.ts`).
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
