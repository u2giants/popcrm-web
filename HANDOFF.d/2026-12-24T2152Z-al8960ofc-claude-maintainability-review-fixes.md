---
issue: none        # six issues carry this work; done when #112, #113, #114, #115, #116 and #117 are all closed with live proof
status: OPEN
owner: next coordinator session (written by claude/loving-curie-262968)
---

# Maintainability review of POP CRM: six planned fixes, none started

## 0. Business decisions only the owner can make

None. Nothing in this workstream needs the owner before work starts.

Already settled, do not re-ask:
- 2026-12-24, Albert: use a coordinator session and "have individual nested opus 5.6 low subsessions fix each".
- 2026-10-30, Albert: only checks that prevent production-data damage or secret leaks may block a merge. The new report in issue 114 is therefore advisory.
- Changing a Contact's Customer must clear or reselect any Department that does not belong to the new Customer ([rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#contacts-and-departments)). Used by issue 116.

Defaults chosen in the plans, reversible, no answer needed: choosing a department on a meeting also fills in a missing customer (116), and staff cannot edit program details in the program window, as today (117).

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, departments, programs, incoming email, meetings, notes, tasks and approvals.
- Website: https://github.com/u2giants/popcrm-web (public, branch `main`), React and TypeScript, live at https://crm.designflow.app, preview https://crm-dev.designflow.app. A code push to `main` releases it through GitHub Actions, GHCR and Coolify.
- Background jobs: https://github.com/u2giants/popcrm-web/tree/main/workers, run by timers on the server `hetz`, plus an always-on service at https://crm-fireflies.designflow.app/health.
- Data: one Supabase database shared with sibling apps. Its structure is owned by https://github.com/popcre/shared-db.
- Old names in code: `Retailer` means Customer, `Buyer` in types means any contact, `Opportunity` means Program.

## 2. What we set out to do, and why

Albert asked for a long-term maintainability review: an overall score, the top 8 to 10 improvements with file references and suggested refactors, and one full fix plan per finding as a GitHub issue. At wrap-up he asked for a coordinator prompt so each fix gets its own nested session.

## 3. Current state

- Review: complete at commit [`b5db990d`](https://github.com/u2giants/popcrm-web/commit/b5db990dc8d9856304f9b34ecff7d98dd024cd7e). Score 7 out of 10. Albert has the full text on a private page.
- Plans: six filed and read back from GitHub; the text matched. Each holds its own STATUS table, steps, tests, rejected approaches and launch prompt.
- Fixes: **none started.** No code, data, setting or database object was changed. Database access was read-only. No branch or pull request exists for them.
- At that commit lint was clean, the build passed and all 510 tests in 77 files passed.

| Issue | Priority | Subject | Main files | Must follow |
|---|---|---|---|---|
| https://github.com/u2giants/popcrm-web/issues/112 | P1 | Skip rules written twice; customer lists read in part | `workers/crm-worker-supabase.mjs` | none |
| https://github.com/u2giants/popcrm-web/issues/114 | P1 | Seven screens have no tests | new test files; step 5 edits `deploy.yml` and packages | none |
| https://github.com/u2giants/popcrm-web/issues/117 | P3 | Unused program panel | `OpportunityModal.tsx`, `OpportunityDrawer.tsx`, `queries.ts` | none |
| https://github.com/u2giants/popcrm-web/issues/113 | P2 | Instant edits can show an empty list or undo by half | `queries.ts`, `ContactsPage.tsx`, `MeetingsPage.tsx` | 114 steps 1 to 4, 117 |
| https://github.com/u2giants/popcrm-web/issues/115 | P2 | Drag-copy errors and hidden extra changes | `DataTable.tsx` | none, but see the table in section 5 |
| https://github.com/u2giants/popcrm-web/issues/116 | P3 | Contact and department rules rewritten per screen | `ContactDrawer.tsx`, `ContactsPage.tsx`, `MeetingsPage.tsx`, create dialogs, `DepartmentsPage.tsx` | 113, 115 |

Four more findings, and part of a fifth (103), were already planned by the architecture review, so no second plan was filed. Our extra evidence is in comments on issues [100](https://github.com/u2giants/popcrm-web/issues/100), [103](https://github.com/u2giants/popcrm-web/issues/103), [106](https://github.com/u2giants/popcrm-web/issues/106), [107](https://github.com/u2giants/popcrm-web/issues/107) and [109](https://github.com/u2giants/popcrm-web/issues/109). They belong to [that handoff](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2137Z-al8960ofc-claude-architecture-review-fixes.md), not this one.

## 4. What did not work, or was ruled out

- No fix was attempted, so there are no failed fixes. Section 7 of each issue lists the approaches rejected and why.
- The unused-code tool `knip` first reported mostly `shared-db/` files; exclude that folder. It also lists `tailwindcss`, `tw-animate-css`, `@fontsource-variable/geist` and `shadcn` as unused. They are loaded from CSS and must stay, unless issue 146 replaces one.
- Printed output from passing tests was hidden by the test runner here. Use assertions, not printed values, to prove a fault.
- Ten separate plans were drafted first. Four were dropped because the architecture review had filed the same work minutes earlier.

## 5. Root causes and key findings

- Reproduced in a scratch copy: the two skip-rule matchers disagree when a stored rule has stray spaces ([arrival](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/crm-worker-supabase.mjs#L771-L783), [sweep](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/crm-worker-supabase.mjs#L1503)). No live rule is affected today.
- Reproduced: an edit can turn a contact list that has not loaded into an empty one ([code](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/src/features/crm/pages/ContactsPage.tsx#L130)).
- Read in code, **not** reproduced: a drag-copy of departments can also change other mail from each sender ([code](https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/src/components/app/DataTable.tsx#L625)). Step 1 of issue 115 settles it.
- Measured: app line coverage 56.6%, background jobs 82.9%.

**Six reviews ran the same day and filed issues 96 to 149.** Work that shares files with ours:

| Ours | Theirs | What to do |
|---|---|---|
| 112 | 99, 106, 118, 122, 123, 125, 129, 133, 134, 136, 141 and two private security plans (worker file) | One session at a time on that file. 112 must land before 106. 136 changes the same skip-rule function. |
| 113 | 103, 119 (`queries.ts`) | 103 decides **what** refreshes, 119 **when** during bulk edits, 113 how an edit is shown and undone. Read all three; build one design. |
| 114 step 5 | 101, 121, 135, 137, 140, 145, 146 (workflow, packages, test setup) | One at a time. 114 steps 1 to 4 do not depend on them. |
| 115 | 119, 128, 132 (`DataTable.tsx`) | 128 and 119 change the same drag-copy and bulk functions. Do 115 steps 1 to 3 first; they build on its many-row writer. |
| 116 | 100, 104, 105, 108, 109, 120 and private security plans (dialogs, contact and department screens) | Take turns. 116 before 108. |
| 117 | 107, 130, 140 (program window, data file) | 117 before 107. Read the comment on 117 about `window.confirm` in the Excel import. |

## 6. Exact next steps

1. Start the coordinator with the prompt at the end of this file. *Worked when* it has listed every session, branch and pull request already working on this repository, and agreed file turns with the other coordinators that are running.
2. Wave 1, together: 112, 114 (steps 1 to 4) and 117. *Worked when* 112 and 117 are closed with live proof, and the seven screens have passing tests on `main`.
3. Wave 2, together: 113, 115 (steps 1 to 3 and 6), and 114 step 5. *Worked when* 113 and 114 are closed with live proof, and 115 phase 1 is live.
4. Wave 3: 116. *Worked when* it is closed with live proof.
5. Close 115 after phase 1, naming phase 2 in the closing comment as its section 8 allows.
6. Delete this file. *Worked when* all six issues are closed.

## 7. Constraints and gotchas

- This repository is public: no customer names, email content, business figures or secrets in commits, issues, tests or screenshots.
- [AGENTS.md](https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md) allows direct commits to `main`. With this many sessions active, use one branch and one pull request per issue.
- Database structure changes happen only in https://github.com/popcre/shared-db. None of these six needs one. The `shared-db/` folder here is an automatic copy; never edit it.
- Worker changes (112) are not live until the server folder is updated and the Fireflies container restarted ([deployment](https://github.com/u2giants/popcrm-web/blob/main/docs/deployment.md)). Check the server folder's commit before claiming proof.
- `workers/**` is task class `reviewer-safety`, `src/**` is `ui-live-workflow`, and packages and workflows are `deployment` ([list](https://github.com/u2giants/popcrm-web/blob/main/.ai-devops/task-gates.json)).
- Line numbers in the plans are from `b5db990d`. Find code by name once anything has landed.
- Issue 114 comes early on purpose: its tests protect the screens that 113 and 116 change.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The Supabase connector gives read access.
- Credentials are in 1Password vault `vibe_coding`: `POP CRM live test login - Codex` and `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`. Never print values.
- Checks: `npm ci`, then `npm run lint`, `npm test`, `npm run build`, `./scripts/check-workflow-shell.sh`.
- Local development uses the live database ([guide](https://github.com/u2giants/popcrm-web/blob/main/docs/development.md)). Use test records.
- Commit as `Albert Hazan <u2giants@users.noreply.github.com>`. Sign GitHub posts with `$AI_GH_SIGNATURE`.

## 9. Open questions and risks

- Main risk: two sessions editing the same file, because several coordinators may run at once. The tables in sections 3 and 5 are the control.
- A few stored emails have a customer but status `UNROUTED`. The cause is not proven; issue 100 covers it.
- A test written for 114 may expose a real fault. Record it on 114 and let the coordinator decide which issue owns it.
- 2026-12-24 decision: the GitHub issues are the plans' only home; there are no separate plan files.

## Coordinator prompt

```text
You are the coordinator for six planned fixes to POP CRM (repository https://github.com/u2giants/popcrm-web, branch main). Goal: finish and prove live every fix filed by the 2026-12-24 maintainability review: issues 112, 113, 114, 115, 116 and 117. The review and all six plans are done. No fix has been started.

Albert asked for this setup in his words: "act as coordinator and have individual nested opus 5.6 low subsessions fix each". Start the sessions below without asking again.

READ FIRST
1. https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md
2. https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2152Z-al8960ofc-claude-maintainability-review-fixes.md (order, overlaps, traps)
3. Each plan is its own issue: https://github.com/u2giants/popcrm-web/issues/112 through /117, comments included. Do not re-plan.

BEFORE STARTING ANYTHING
Six reviews filed issues 96 to 149 the same day, and other coordinators may be running. List the open sessions, branches and pull requests on this repository. Agree file turns with any coordinator that is running. If nobody is working on a shared file, go ahead. Never let two sessions edit the same file at once.

HOW TO RUN EACH FIX
- One nested session per issue: model claude-opus-5-6, effort low, fresh context, its own worktree, named "crm-<issue number>".
- Its brief: the issue link, the handoff link, the overlapping issues to read (below), what must already have landed, and: "Confirm the finding still exists, then follow the issue's plan and its launch prompt. One branch and one pull request. Update the issue's STATUS table with evidence. Report only when finished, blocked, or needing a decision."
- The session does its plan's lead-only steps itself and may give helper-ok steps to Haiku at high effort.
- You do not write fixes. You start sessions, answer their questions, check results and keep the order.

ORDER (start a fix only when what it follows has landed)
- Wave 1, together: 112; 114 steps 1 to 4; 117.
- Wave 2, together: 113 (after 114 steps 1 to 4 and 117); 115 steps 1 to 3, then 6; 114 step 5, in the same session that did steps 1 to 4.
- Wave 3: 116 (after 113 and 115).
- 115 steps 4 and 5 are not part of this job. Its section 8 says when they are worth doing.

OVERLAPS
- 112 shares the worker file with 99, 106, 118, 122, 123, 125, 129, 133, 134, 136, 141 and two private security plans. One session at a time; land 112 before 106.
- 113 with 103 and 119: read all three and build one design. 103 decides what refreshes, 119 when, 113 how an edit is shown and undone.
- 114 step 5 with 101, 121, 135, 137, 140, 145 and 146: one at a time on the workflow, packages and test setup.
- 115 with 119, 128 and 132: land 115 steps 1 to 3 first; the others build on it.
- 116 with 100, 104, 105, 108, 109 and 120: take turns; 116 before 108.
- 117 with 107, 130 and 140: 117 before 107.
- Those other issues are not yours to fix.

LANDING
- Merge a pull request yourself, after you have read its diff and lint, tests and build pass. Merge one at a time, and have later sessions update from main first.
- 112 is not live until the server's folder is updated and the Fireflies container restarted. See docs/deployment.md, "Host workers".
- None of these fixes needs a database structure change. If one seems to, stop that fix: it belongs in popcre/shared-db.
- This repository is public: no customer names, email content, business figures or secrets in commits, issues, tests or screenshots.

A FIX IS DONE WHEN
Every box in section 13 of its issue is checked, the live version is confirmed, live proof is on the issue, and you have verified it yourself. A session saying so is not proof. Then close the issue and start what follows it. Close 115 after steps 1 to 3 and 6, naming the later steps in the closing comment.

FINISH
When all six are closed, delete the handoff file. If you must stop early, write a new handoff saying which issues are done, in progress and not started.

Start now with 112, 114 and 117.
```
