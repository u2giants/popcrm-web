---
issue: 111
status: OPEN
owner: codex/crm-coordinator-01a2bd51
summary: Single coordinator for remaining architecture and best practices work across three PopCRM chats.
kind: handoff
read-when: Taking over the December 28 PopCRM task queue
---
# PopCRM coordinator • December 28, 2026

## 0. Business decisions
No decision due now. After a full clean day, seek Albert’s approval before permanent deletion of the three retired containers. Preserve them until then. Existing answers cover installing and testing alerts (Q183), deleting the retired setting (Q184) and the narrowly scoped two saves (Q185). Preserve all limits below. Check private answers before raising any question again.

## 1. Application
POP staff use [PopCRM](https://crm.designflow.app) for Customers, Contacts, email, programs and meetings. The website, meetings service and five scheduled jobs share data.

## 2. Assignment
One successor coordinates the three unarchived PopCRM chats. Keep the detailed [architecture](https://github.com/u2giants/popcrm-web/blob/6bb2bb30/HANDOFF.d/2026-12-27T1735Z-al8960ofc-claude-close-nested-architecture.md) and [best practices](https://github.com/u2giants/popcrm-web/blob/6bb2bb30/HANDOFF.d/2026-12-27T1545Z-al8960ofc-claude-close-nested-best-practices.md) briefs for tests, access and rollback. This update replaces their staffing instructions and stale status.

## 3. Verified state
[Baseline](https://github.com/u2giants/popcrm-web/commit/6bb2bb30). Excel mapping [91](https://github.com/u2giants/popcrm-web/issues/91#issuecomment-7812280832) closed with 1,170 eligible Buyers in both exports. [Knowledge work](https://github.com/popcre/ai-devops/issues/3625) also complete. [Search 207](https://github.com/u2giants/popcrm-web/issues/207#issuecomment-8128448512) closed after 184 unchanged access outcomes and both searches under two seconds. No children for these. This handoff changes documentation only.

## 4. Failed attempts
Remote desktop and fresh browser control both refused input for 105. Both saves remain unused. Galaxy returned 503 before any alert installation. The unpushed [Ansible](https://github.com/u2giants/ansible) change 1fd27d3 covers only one workflow and shipment was refused. Preserve it locally. The deployment refusal on 127 also applies to a merge that deploys.

## 5. Dependencies
Use [102](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8143053774) for exclusive release windows. Previous windows released. Verify current owners, open changes and deployed versions before each action. Coordinate shared files and host work across both tracks.

## 6. Task queue
Start one fresh Codex CLI gpt-6.2-sol medium subagent per distinct eligible task, maximum three concurrent across both tracks. Use isolated current-upstream worktrees. Record issue, session, branch, scope and proof on existing records. Queue dependencies in order. Resume the same child where possible. Children prepare changes and PRs. Coordinator owns review, merge, production decisions, live verification and closure. Reroute after 30 minutes without progress.

### Architecture
- [102](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8053606918) Q107 safeguards apply. [Clean interval passed](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8127045490) with 110 starts. No switches yet. Preserve [Ansible 50](https://github.com/u2giants/ansible/pull/50) at eb16053c. Check Galaxy recovery and repair ownership, rerun lint, hosted rollback rehearsal and read-only diff on current head. Require Linux production check with exact Q107 authority. Start empty, switch apply-ignore-rules, roll back, forward again, then one at a time ending with contact-sync. Verify actual image, commit, dependency, both Outlook mailboxes and natural exits. Never restart old meetings container. Roll back to compatible released image. Website and meetings service verified at [223](https://github.com/u2giants/popcrm-web/pull/223). Timers may follow main before image release.
- [105](https://github.com/u2giants/popcrm-web/issues/105#issuecomment-8127407483) Albert said “Q185: A: Yes, make both saves on that test contact with my sign-in.” Only the designated test record per [protocol](https://github.com/u2giants/popcrm-web/issues/105#issuecomment-8127631791). Verify harmless native focus, reserve desktop and release window, confirm unique original fingerprint and twelve related tables. Two visible signed-in Contacts windows with real-time subscriptions, initial pages and quiet minute. Only when measurement and restoration reliable, change then restore exactly once. Each save requires zero list reloads, two single reads in A and one in B within 15 seconds and visible B update. Independently confirm restoration and counts. Update section 13. No third save.
- [188](https://github.com/u2giants/popcrm-web/issues/188#issuecomment-8156299758) historical evidence only. [Separate Customers rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/email-capture-and-program-linkage.md#routing-email-on-a-shared-customer-domain) live. Three real messages reached both Customers separately and 3,448 protected rows unchanged. [Historical review](https://github.com/u2giants/popcrm-web/issues/188#issuecomment-8133172448) supported 345 of 1,604. All 1,259 remaining IDs checked, 969 unavailable and 290 inconclusive. Seek new authorized dated evidence or supported ID translation only. Current access lacks translation permission. Never infer past links from current Buyers, repeat the same lookup or change manual rows. Preserve private originals before any authorized correction. Keep open until proven.
- [106](https://github.com/u2giants/popcrm-web/issues/106) after 102 and 188. Reconcile external 211 (meeting setting required), 213, 125, 147 and 231 before splitting worker. Prove all five jobs on released image.
- After 105, [109](https://github.com/u2giants/popcrm-web/issues/109) isolate four Data Admin tools and verify each loads only its data. Then [108](https://github.com/u2giants/popcrm-web/issues/108) remove shared component dependencies on CRM screens and verify live. Then [107](https://github.com/u2giants/popcrm-web/issues/107) split and type-check data access, notify 140 before and after. After both 107 and 106, [110](https://github.com/u2giants/popcrm-web/issues/110) align [standard terms](https://github.com/popcre/shared-db/blob/main/docs/business-rules/standard-terms.md) and test Buyer inclusion and exclusion.

### Best practices
- [127](https://github.com/u2giants/popcrm-web/issues/127#issuecomment-8142695913) removed the retired server setting and synchronized the protected copy. All 60 scheduled runs passed. Never repeat deletion. [231](https://github.com/u2giants/popcrm-web/pull/231) passed 1,140 tests, lint, build and checks. Resolve missing supported CRM release route before merging. Reserve on 102, reconcile main, verify production, preview, worker, timer checkout and authenticated searches. Update [8320](https://github.com/popcre/shared-db/issues/8320).
- [138](https://github.com/u2giants/popcrm-web/issues/138#issuecomment-8127213416) retry [scoped installation](https://github.com/u2giants/ansible/actions/runs/52149766303) when Galaxy recovers, separate from migration. Use only popcrm_worker_notify and popcrm_service_watch. Verify watcher, approved drill, scheduled notifications and sanitized preview report. Reconcile [221](https://github.com/u2giants/popcrm-web/pull/221) after watcher success.
- [140](https://github.com/u2giants/popcrm-web/issues/140#issuecomment-8127528845) step 3 live through [208](https://github.com/u2giants/popcrm-web/pull/208), 352 tests and all five jobs passed. Start step 5 only after 107 closes live. Verify strict checks and unchanged job behavior.
- [146](https://github.com/u2giants/popcrm-web/issues/146) waits for [97](https://github.com/u2giants/popcrm-web/issues/97#issuecomment-8128075354) closure. Migration must refresh timer dependencies through 102 and prove natural Outlook success (ws 8.21.0 versus released 8.23.4). Then replace three add-ons per plan. Repeat preview export, open in desktop Excel and reimport unchanged with zero edits. Prior private preview had 1,160 Buyers, hidden Choices and zero formulas. This host lacked Excel and browser file selection failed.

## 7. Constraints
Follow [project rules](https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md), protected main, current gates and shared database ownership. No bypasses, overlapping edits, direct host installs or manual timer runs. Respect external owners. Keep live proof on each issue.

## 8. Access
GitHub and Codex CLI available on the originating host. Verify successor access independently. Use 1Password only for credentials. Keep private evidence out of GitHub. Preserve existing local settings and open proof worktrees.

## 9. Risks and completion
Recheck external dependencies at transitions. Retire the December 24 and 27 notes by track only after live closure and preservation of lasting decisions. Close [111](https://github.com/u2giants/popcrm-web/issues/111) after its children and 188. Retire this combined note only when both tracks are complete. Run wrap-up and verify released ownership.
