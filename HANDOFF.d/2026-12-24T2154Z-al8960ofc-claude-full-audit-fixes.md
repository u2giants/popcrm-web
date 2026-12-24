---
issue: 150                            # tracking card; done when all ten plans have live proof
status: OPEN
owner: next coordinator session (written by claude/peaceful-lalande-cb8714)
---
# Full codebase audit of POP CRM: ten planned fixes, none started

## 0. Business decisions only the owner can make

None. Nothing in this workstream needs the owner before work starts.

Already settled, do not re-ask:
- 2026-12-24, Albert: use "a new session to act as coordinator and have individual nested opus 5.6 low subsessions fix each".
- 2026-08-25, Albert: email is linked to a program by "subject-line data that identifies the program" ([rule 2](https://github.com/popcre/shared-db/blob/main/docs/business-rules/email-capture-and-program-linkage.md)). Issue 125 states how its plan reads this rule.
- Summary batches never go through Straitly, and exhausted direct AI credit is normal, not a fault (issue 141).

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, departments, programs, incoming Outlook email and meeting notes.
- Website: https://github.com/u2giants/popcrm-web (public, branch `main`), React and TypeScript, at https://crm.designflow.app (preview https://crm-dev.designflow.app). A code push to `main` releases it; a push of Markdown only does not.
- Background jobs: https://github.com/u2giants/popcrm-web/tree/main/workers, run by timers on the server `hetz`, plus an always-on meeting service (container `popcrm-fireflies`, https://crm-fireflies.designflow.app/health).
- Data: one Supabase database shared with sibling apps. Its structure is owned by https://github.com/popcre/shared-db. `shared-db/` in this repository is an automatic copy; never edit it.

## 2. What we set out to do, and why

Albert asked for a rigorous audit of the whole codebase (security, correctness, architecture, code quality, performance, tests, dependencies), ranked, with a full fix plan filed on GitHub for every issue. At wrap-up Albert asked for a coordinator to carry out the fixes.

## 3. Current state

- Report: complete, https://claude.ai/artifact/QWZcADf5X2km77J8viZJTc (private to Albert). The issues are enough without it.
- Tracking card: https://github.com/u2giants/popcrm-web/issues/150
- Fixes: **none started.** No code, data, setting or database object was changed. Live data was only read. No branch or pull request exists for any fix.
- At [`b5db990d`](https://github.com/u2giants/popcrm-web/commit/b5db990dc8d9856304f9b34ecff7d98dd024cd7e) all 510 tests, lint and the build passed. Later commits seen were documents and automatic shared-db copies.

| Issue | Priority | Subject | Main files | Take turns with |
|---|---|---|---|---|
| https://github.com/u2giants/popcrm-web/issues/125 | P2 | Program matching is reversed; removed programs still match | `workers/crm-worker-supabase.mjs` | 99 first if it is active |
| https://github.com/u2giants/popcrm-web/issues/128 | P2 | Drag-copy writes a choice the row does not offer | `DataTable.tsx` | 115, 119 |
| https://github.com/u2giants/popcrm-web/issues/130 | P2 | Search and Overview links open nothing | `useRecordSelection.ts`, `api.ts`, three screens | 103, 107 |
| https://github.com/u2giants/popcrm-web/issues/134 | P2 | Ten failing meetings block all later retries | `crm-worker-supabase.mjs` | 129 (same function) |
| https://github.com/u2giants/popcrm-web/issues/132 | P3 | Tables jump to page 1 | `DataTable.tsx` and its callers | 128, 115 |
| https://github.com/u2giants/popcrm-web/issues/136 | P3 | Skip-rule job overwrites a fresh choice | `crm-worker-supabase.mjs` | 112 (same function) |
| https://github.com/u2giants/popcrm-web/issues/139 | P3 | Data stays in memory after sign-out | `main.tsx`, `auth.tsx` | 126 first if it is active |
| https://github.com/u2giants/popcrm-web/issues/141 | P3 | Failed summary batch is silent and resent | `summary-batch.mjs`, `crm-worker-supabase.mjs` | other worker fixes |
| https://github.com/u2giants/popcrm-web/issues/143 | P3 | Same Outlook message stored twice | `crm-worker-supabase.mjs`, shared-db | 122 (same function) |
| https://github.com/u2giants/popcrm-web/issues/145 | P3 | Tests use the network; no browser checks | `vitest.config.ts`, `deploy.yml` | 114; and 101, 121, 135, 137 for `deploy.yml` |

"Take turns" is about two sessions editing one file, not a missing prerequisite. If the other issue is not being worked on, go ahead. The one real gate is inside 143: its cause must be proven (step 1) before anything is changed.

## 4. What did not work, or was ruled out

- No fix was attempted, so there are no failed fixes. Section 7 of each plan lists the approaches rejected and why.
- Six audits ran at the same moment and filed duplicates. One pair was closed by both sides at once, leaving no live plan for a short time. Settled now: **136 is live (131 closed), 145 is live (144 closed), and 134 is live beside 129** (129 saves the meeting before answering; 134 owns retry order, delay and reporting). Read the comments on 134, 136 and 145 as well as their plans.
- Vitest hid the console output of a throwaway test. Write results to a file instead.
- Not proven: the cause of the duplicate email (143), and why 1,457 older emails are Skipped but carry a customer (last changed 2026-07-17; noted on 136).

## 5. Root causes and key findings

- One business rule is often written in several places, and the copies disagree.
- Some jobs read a list, then write later without checking that the row is unchanged. `buildRerouteWrite` in the [worker file](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/crm-worker-supabase.mjs#L1233) is the good pattern to copy.
- Reproduced with the real code and invented data: 125, 128, 130, 132, 134, 136, 141. Found by reading only: 139.
- Several faults are dormant: on 2026-12-24 there was one program (archived), no subject skip rule and no meeting waiting for retry. A quiet live system is therefore **not** proof of a fix. Use an agreed test record.

## 6. Exact next steps

1. Start the coordinator with the prompt at the end of this file. *Worked when* it has listed every open pull request, branch and running session on this repository, and agreed file turns with any other CRM coordinator.
2. First wave, together (separate files): 128, 130, 134, and 145 steps 1 and 2. *Worked when* 128, 130 and 134 have live proof on their issues, and the tests run without contacting any website.
3. Worker file, one at a time after 134: 125, 136, 141. *Worked when* each has live proof on its issue.
4. Table file, after 128: 132. Sign-in file: 139, after 126 if that is active. Then 145 steps 3 and 4. *Worked when* as above.
5. 143 last in the worker file. Its step 1 is read-only and can run at any time. *Worked when* its cause is proven or disproven on the issue, and the remaining steps are done or dropped on that evidence.
6. Tick each box on https://github.com/u2giants/popcrm-web/issues/150, close it and delete this file. *Worked when* all ten issues are closed with live proof.

## 7. Constraints and gotchas

- This repository is public. No customer names, addresses, contacts or secrets in commits, issues or logs.
- Read [AGENTS.md](https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md) first, then the parts of [quirks](https://github.com/u2giants/popcrm-web/blob/main/docs/quirks.md) for the area.
- One session at a time on `crm-worker-supabase.mjs`, `DataTable.tsx`, `auth.tsx` and `deploy.yml`, counting the other coordinators' sessions. All worker fixes come before issue 106, which splits that file.
- Worker changes reach production only when the folder on `hetz` is updated and the meeting container restarted, unless issue 102 has replaced that.
- Database structure (143 step 2) goes only through `popcre/shared-db` and the `shared-db-change` skill.
- 143 step 5 deletes production rows: export first, and never remove a copy a person filed.
- Declare the task class with `ai-task-gates`. Sign GitHub posts with `$AI_GH_SIGNATURE`. No wait or hold over 30 minutes.

**Other handoffs of the same day** (most plan their own coordinator): [architecture, 99 to 110](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2137Z-al8960ofc-claude-architecture-review-fixes.md), [security, card 147](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2145Z-al8960ofc-claude-security-audit-fixes.md), [performance, 118 to 124](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2130Z-al8960ofc-claude-performance-audit.md), and best practices in [pull request 148](https://github.com/u2giants/popcrm-web/pull/148). The code quality audit (112 to 117) had no handoff yet when this was written.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The Supabase connector gives read access.
- Live test login: 1Password vault `vibe_coding`, item `POP CRM live test login - Codex`. Worker settings: same vault, item `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`. Never print values.
- Local setup: [development guide](https://github.com/u2giants/popcrm-web/blob/main/docs/development.md). **Local development uses the live database.**
- Checks: `npm ci`, `npm run lint`, `npm test`, `npm run build`, `./scripts/check-workflow-shell.sh`.

## 9. Open questions and risks

- Not inspected in the audit: the job server itself, clicking through the live site, some smaller panels and dialogs.
- Small observations without a plan: the public customer-logo folder can be written by any CRM user; `fmtAmount` is copied in `ProgramsPage.tsx`; `matchRetailerBySubjectHistory` does not escape `%` and `_`; the meeting drawer shows a link icon that is not a link.
- Line numbers are from `b5db990d`. Find functions by name if they moved.

## Coordinator prompt

```text
You are the coordinator for the ten fixes from the full codebase audit of POP CRM.
Repository: https://github.com/u2giants/popcrm-web (public, branch main).
Goal: each of the ten issues below is fixed, live and proven, and tracking card
https://github.com/u2giants/popcrm-web/issues/150 is closed.

Already done: the audit and ten complete plans, one per issue. No fix is started.
Read first, and do not re-audit or re-plan:
https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md
https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2154Z-al8960ofc-claude-full-audit-fixes.md

The ten issues (https://github.com/u2giants/popcrm-web/issues/<number>):
125, 128, 130, 132, 134, 136, 139, 141, 143, 145

1. First list the open pull requests, branches and running sessions on this repository.
   Other coordinators may be fixing issues 96 to 149 from the same day. Agree with them
   who holds each shared file. Do not fix issues that are not on this list.
2. Give each issue its own nested session: a child of this one, model Opus 5.6, effort
   low, in its own worktree. Its brief: the issue link, the files it may edit, and
   "follow the plan in the issue; read its STATUS table and comments first". If you
   cannot start a child at that model and effort, say so; do not switch to another.
3. Start together: 128, 130, 134, and 145 steps 1 and 2.
   Then one at a time in the worker file: 125, 136, 141, 143.
   After 128: 132. Then 139, after issue 126 if someone is working on it.
   Then 145 steps 3 and 4.
   Only one session at a time, from any coordinator, may edit
   crm-worker-supabase.mjs, DataTable.tsx, auth.tsx or deploy.yml.
4. For 143, change nothing until its step 1 proves the cause. Database structure goes
   only through popcre/shared-db. Export before removing any row.
5. Verify each fix yourself before closing its issue: read the diff, see lint, tests and
   build pass, confirm the release, and see the live proof on the issue. Several faults
   are dormant, so a quiet system proves nothing; use an agreed test record.
6. Nested sessions report only when finished, blocked, or needing a shared file. If one
   makes no progress for 30 minutes, reroute it. Ask Albert only business-meaning
   questions.
7. No customer names, addresses or secrets in anything public. Sign GitHub posts.

Finished when all ten boxes on the card are ticked with live proof, the card is closed,
and the handoff file is deleted.
```
