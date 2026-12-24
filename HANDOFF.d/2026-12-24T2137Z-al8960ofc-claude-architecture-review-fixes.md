---
issue: 111                            # architecture review; done when #99 to #110 are all closed with live proof
status: OPEN
owner: next coordinator session (written by claude/bold-bhabha-f3a6c7)
---

# Architecture review of POP CRM: 12 planned fixes, none started

## 0. Business decisions only the owner can make

None. Nothing in this workstream needs the owner before work starts.

Already settled, do not re-ask:
- 2026-12-24, Albert: fix each finding through a coordinator session that gives each one its own nested Opus 5.6 low subsession.
- 2026-10-27, Albert: a sender's web domain belongs to a Customer only when it equals that Customer's domain or is a subdomain of it, and exactly one Customer matches ([Customer lifecycle](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#customer-lifecycle)).
- Buyer means a contact who qualifies through a company labeled Active Customer or Potential Customer ([standard terms](https://github.com/popcre/shared-db/blob/main/docs/business-rules/standard-terms.md)).

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, departments, programs, incoming email and meeting notes.
- Website: https://github.com/u2giants/popcrm-web, React + TypeScript, served from Coolify at https://crm.designflow.app (preview https://crm-dev.designflow.app).
- Background jobs: the `workers/` folder of the same repository, run by timers on the server `hetz`, plus an always-on service at https://crm-fireflies.designflow.app/health.
- Data: one Supabase database shared with sibling apps. Its structure is owned by https://github.com/popcre/shared-db.

## 2. What we set out to do, and why

Albert asked for an architecture review (structure, separation, coupling, dependency direction, scaling, abstractions, fit with the business), a prioritized list of improvements, and a full fix plan on GitHub for every issue found. At wrap-up he asked for a coordinator session to carry out the plans.

## 3. Current state

- Review: complete, in https://github.com/u2giants/popcrm-web/issues/111.
- Plans: 12 filed, each self-contained with steps, tests, rejected approaches and a launch prompt. Filed text was read back and matched.
- Fixes: **none started.** No code, data, setting or database object was changed. No branch or pull request exists for them.
- Written against commit [`b5db990d`](https://github.com/u2giants/popcrm-web/commit/b5db990dc8d9856304f9b34ecff7d98dd024cd7e). Later commits seen up to `06cadadf` were automatic shared-db copies only.
- Lint, tests and build were not run in this session, because no code changed.

| Issue | Priority | Subject | Must follow |
|---|---|---|---|
| https://github.com/u2giants/popcrm-web/issues/99 | P1 | Email filed under the wrong customer | none |
| https://github.com/u2giants/popcrm-web/issues/100 | P1 | Side-panel customer choice can be changed back | 99 (same page file) |
| https://github.com/u2giants/popcrm-web/issues/101 | P1 | Database copies trigger live releases | none |
| https://github.com/u2giants/popcrm-web/issues/102 | P2 | Background jobs have no tracked release | 99, 101 |
| https://github.com/u2giants/popcrm-web/issues/103 | P2 | Refresh rules kept by hand | 100 |
| https://github.com/u2giants/popcrm-web/issues/104 | P2 | Bulk changes run from the browser | 100, 103 |
| https://github.com/u2giants/popcrm-web/issues/105 | P2 | Full contact downloads | 104 |
| https://github.com/u2giants/popcrm-web/issues/106 | P3 | Worker is one large file | 99, 102 |
| https://github.com/u2giants/popcrm-web/issues/109 | P3 | Data Admin is four tools in one page | 103, 104, 105 |
| https://github.com/u2giants/popcrm-web/issues/108 | P3 | Layers depend the wrong way | 109 |
| https://github.com/u2giants/popcrm-web/issues/107 | P3 | Data access in one untyped file | 108 |
| https://github.com/u2giants/popcrm-web/issues/110 | P3 | Old names contradict business terms | 107, 106 |

Some of these orderings are business logic from the plans; the rest only stop two sessions editing the same files.

## 4. What did not work, or was ruled out

- No fix was attempted, so there are no failed fixes. Each plan's section 7 lists the approaches rejected and why.
- Dropped as a finding: the way the app picks a user's main role. It looked fragile, but roles arrive ordered so administrator comes first, and it causes no fault.
- Dropped as a finding: the size of the shared table component. It does one job and has five test files. Another review has since planned work there (issue 115).
- Tried to prove that 51 emails with a customer but status `UNROUTED` came from the side-panel fault in issue 100. They are consistent with it, but the cause is **not** proven.

## 5. Root causes and key findings

- Main cause across findings: business rules have no single home. Website, side panel and jobs each hold a copy, and the copies disagree.
- Wrong customer (issue 99): a database text search meant to fetch candidates is trusted as the decision, in [`matchingRetailersByDomain`](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/crm-worker-supabase.mjs#L354-L380) and [`customerForDomain`](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/crm-worker-supabase.mjs#L1321). Live, read-only: 78 messages and 5 contacts wrong. They will not correct themselves after the code fix.
- Lost choice (issue 100): the six-hourly job protects only rows marked `MANUAL` ([`mayReroute`](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/lib/worker-foundation.mjs#L52)), and the side panel does not set that mark.
- Releases (issue 101): 188 of the latest 200 release runs were automatic copies of shared-db.

**Other reviews ran at the same time and filed overlapping issues.** Check these before editing:

| Theirs | Ours | What to do |
|---|---|---|
| https://github.com/u2giants/popcrm-web/issues/121 | 101 | Same release filter. Do it once and record it on both. 121 also covers browser caching, which 101 does not. |
| https://github.com/u2giants/popcrm-web/issues/120 | 105 | Same contact downloads. One session reads both plans and does the work once. |
| https://github.com/u2giants/popcrm-web/issues/119 | 103 | Both change refresh rules. 119 is about repeated reloads in bulk edits. Agree one refresh map. |
| https://github.com/u2giants/popcrm-web/issues/112 and https://github.com/u2giants/popcrm-web/issues/118 | 99, 106 | Same worker file. Never edit at the same time. Both should land before 106. |
| https://github.com/u2giants/popcrm-web/issues/113 | 103, 109 | Same save hooks. |
| https://github.com/u2giants/popcrm-web/issues/116 and https://github.com/u2giants/popcrm-web/issues/117 | 105, 108 | Same dialogs and screens. |

Issues 96, 97 and 98 (security) are independent, except that 98 may protect `main`, which would make pull requests mandatory.

## 6. Exact next steps

1. Start the coordinator with the prompt at the end of this file. *Worked when* it has listed any session already working on these or the overlapping issues.
2. Wave 1, together: 99 and 101. *Worked when* both are live with proof on their issues.
3. Wave 2: 100, then 103, in the browser; 102 at the same time, in the jobs, once 99 and 101 have landed. *Worked when* each issue's section 13 boxes are checked.
4. Wave 3: 104, then 105, in the browser; 106 at the same time, in the jobs, once 102 has landed. *Worked when* as above.
5. Wave 4, one at a time: 109, 108, 107, 110. *Worked when* as above.
6. Close issue 111 and delete this file. *Worked when* issues 99 to 110 are all closed with live proof.

## 7. Constraints and gotchas

- This repository is public. No customer names, domains, contacts or secrets in commits, issues or logs.
- Database structure changes happen only in `popcre/shared-db`, through its own procedure (issues 104, and 105 phase 2 if triggered). `shared-db/` here is an automatic copy; never edit it.
- [AGENTS.md](https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md) says to commit to `main`. `main` was unprotected on 2026-12-24. With several sessions active, use one branch and pull request per issue so work lands in order.
- `workers/**` is task class `reviewer-safety`. Worker changes are not live until the server folder is updated and the service restarted (until 102 lands).
- Issue 99 step 6 changes live customer data. Save the affected rows first, and never touch rows marked `MANUAL`.
- Line numbers in the plans are from `b5db990d`. Find functions by name after the first change lands.
- Issues 107 to 110 move many files. Do not run them beside other browser work.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The Supabase connector gives read access for checks.
- Credentials are in 1Password vault `vibe_coding`: `POP CRM live test login - Codex` and `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`. Never print values.
- Checks: `npm ci`, then `npm run lint`, `npm test`, `npm run build`, `./scripts/check-workflow-shell.sh`.
- Commit as `Albert Hazan <u2giants@users.noreply.github.com>`. Sign GitHub posts with `$AI_GH_SIGNATURE`.

## 9. Open questions and risks

- The jobs actually installed on `hetz` were not inspected. Issue 102 step 1 does this.
- It is unknown whether the server's `ai` account may start containers (issue 102).
- How many thread-matched messages are misfiled beyond the 78 is unknown. Issue 99 step 1 answers it.
- Main risk: two sessions editing the same file, including sessions started from the other reviews. The order in section 3 and the overlap table are the control.
- 2026-12-24 decision: the GitHub issues are the plans' only home; there are no separate plan files.

## Coordinator prompt

```text
You are the coordinator for 12 planned fixes to POP CRM (repository https://github.com/u2giants/popcrm-web, branch main). Goal: finish and prove live every fix from the 2026-12-24 architecture review. Nothing has been started; the review and all 12 plans are done.

Albert asked for this setup in his words: "act as coordinator and have individual nested opus 5.6 low subsessions fix each". So start the sessions below without asking again.

READ FIRST
1. https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md
2. https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2137Z-al8960ofc-claude-architecture-review-fixes.md (order, overlaps, traps)
3. https://github.com/u2giants/popcrm-web/issues/111 (the review)
The plan for each fix is its own issue: https://github.com/u2giants/popcrm-web/issues/99 through /110. Do not re-plan.

BEFORE STARTING ANYTHING
Check for sessions, branches or pull requests already working on issues 96 to 121. Other reviews filed overlapping issues (112 to 121). If one is in progress on the same files, coordinate with it or wait for it to land; never do the same work twice.

HOW TO RUN EACH FIX
- One nested session per issue: model claude-opus-5-6, effort low, fresh context, its own worktree, named "crm-<issue number>".
- Its brief: the issue link, the handoff link, which overlapping issue to read (below), what must already have landed, and: "Follow the issue's plan and its launch prompt. One branch and one pull request. Update the issue's STATUS table with evidence. Report only when finished, blocked, or needing a decision."
- Each session does its plan's lead-only steps itself and may give helper-ok steps to Haiku at high effort.
- You do not write the fixes. You start sessions, answer their questions, check the results, and keep the order.

ORDER (start a fix only when what it follows has landed and is live)
- Wave 1, together: 99 and 101.
- Wave 2: browser 100, then 103. At the same time, jobs: 102.
- Wave 3: browser 104, then 105. At the same time, jobs: 106.
- Wave 4, one at a time: 109, 108, 107, 110.
Never run two sessions that edit the same files.

OVERLAPS
- 101 with 121: do the release filter once and record it on both. The rest of 121 is separate.
- 105 with 120: one session reads both plans and does the work once.
- 103 with 119 and 113: agree one refresh design; do not build two.
- 99 and 106 share the worker file with 112 and 118. Both should land before 106. If nobody owns them by then, tell Albert.
- Issues 96 to 98 and 112 to 121 are otherwise not yours to fix.

LANDING
- Merge a pull request yourself only after you have read its diff and lint, tests and build pass. Merge one at a time, and have later sessions update from main first.
- Database structure changes (104, and 105 phase 2 only if its threshold is met) go through popcre/shared-db using the shared-db-change procedure, never here.
- 99 step 6 changes live customer records. Before it runs, check yourself that the affected rows are saved, that the counts match step 1, and that no row marked MANUAL is included.
- This repository is public: no customer names, domains, contacts or secrets in commits, issues or logs.

A FIX IS DONE WHEN
Every box in section 13 of its issue is checked, the live version is confirmed, live proof is on the issue, and you have verified it yourself. A session saying so is not proof. Then close the issue and start the next one.

FINISH
When 99 to 110 are all closed, close 111 and delete the handoff file. If you must stop early, write a new handoff saying which issues are done, in progress and not started.

Start now with 99 and 101.
```
