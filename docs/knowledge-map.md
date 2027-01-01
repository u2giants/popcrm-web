---
summary: Decision sources and workflow boundaries for this project.
kind: living
status: current
read-when: Starting work or recovering a decision
---

# Engineering decisions

Check the linked section and its exceptions before applying a decision.

- [approval stage free form](../docs/quirks.md#crm_licensor_approval_threadstage-is-free-form) — Treat crm_licensor_approval_thread.stage as free-form keyword-matched text; never hard-code an unverified status enum.
- [one failing list](../docs/architecture.md#data-loading) — Each CRM page loads its own lists through separate hooks, so one failing list shows its own error and never blanks the app.
- [refresh map](../docs/architecture.md#data-loading) — Which lists refresh after a change is decided only in src/features/crm/cacheMap.ts, used by save hooks and realtime.
- [select-all bulk overwrite](../docs/critical-incidents.md#2026-10-27-select-all-bulk-action-overwrote-447-email-domain-classifications) — Bulk actions apply only to rows visible on the page and confirm the exact count; recover overwrites from a point-in-time copy, never live rollback.
- [ci build arg commit stamp](../docs/quirks.md#commit-stamp-comes-from-build-args-not-git-in-ci) — vite.config.ts reads COMMIT_HASH and COMMIT_DATE build args before falling back to git because Docker excludes .git.
- [contacts zero page timeout](../docs/critical-incidents.md#2026-06-22-contacts-zero-after-supabase-cutover--contact-view-timeoutaccess-gate) — Verify authenticated REST page loads and app.profile.auth_user_id mapping before changing contact segmentation.
- [coolify proxy 502](../docs/critical-incidents.md#2026-06-22-bad-gateway-after-deploy--coolify-proxy-lost-docker-socket) — On 502 after deploy, check container health first; if Traefik lost the Docker socket, restart coolify-proxy.
- [Buyer lists and department mapping](../docs/quirks.md#crm-record-types-and-buyer-eligibility) — CrmContact covers all contacts. Buyer Excel checks eligibility with isBuyer.
- [customer status other scoped](../docs/quirks.md#customer_status-labelstones-are-context-specific--other-is-not-a-global-label-override) — Keep OTHER relabeled as Not a Customer only in customer-status helpers, never in the global label() override map.
- [customer tab counts match rows](../docs/quirks.md#customer-tab-counts-must-equal-the-rows-the-tab-renders) — Compute Customers tab counts from the same dataset and filters rendered in the table; never infer customer_status from hub status.
- [customer tabs server segments](../docs/quirks.md#customer-tabs-use-server-segments) — Customers page tabs read from server segment RPCs instead of full paging or exact head counts on api.crm_customer_list.
- [customers triage ingested domains](../docs/quirks.md#customers-triage-is-ingested-domains-not-customer-rows) — Customers Triage reads crm.ingested_domain via api.crm_ingested_domain_list and never mixes email domains into core.customer.
- [arbitrary query limits](../docs/critical-incidents.md#2026-06-22-live-query-refactor-capped-crm-screens) — Do not add arbitrary positive limits to CRM list hooks without server pagination, search, and aggregate counts.
- [approvals schema mismatch](../docs/critical-incidents.md#2026-06-12-every-page-blank--approvals-schema-mismatch--all-or-nothing-loader) — Verify requested fields against actual information_schema.columns and avoid all-or-nothing collection bootstrap.
