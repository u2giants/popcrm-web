---
issue: none        # five issues carry this work; done when #127, #138, #140, #146 and #207 are all closed with live proof
status: OPEN
owner: next coordinator session (written by claude/close-nested-best-practices)
---

# Handoff: POP CRM best-practices fixes, 7 of 11 finished, session tree closed December 27, 2026

Continues [the plan handoff of December 24](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2145Z-al8960ofc-claude-best-practices-audit-plans.md). Where the two differ, this file is newer. Times for people are New York time (EST).

## 0. BUSINESS DECISIONS ONLY THE OWNER CAN MAKE

Both are on the private page [Questions for Albert](https://claude.ai/artifact/HPPhzjVmFJRi5qUxeakGkW). Do not explain them again in chat; name only the number and title. When Albert has answered, act on it and mark the question answered.

**Blocking**
- **Q183: May the AI now install the POP CRM failure alerts on the server and send the three TEST emails?** Blocks task 1. Recommendation: yes. Albert chose on December 26: "Switch it on / I install the alerts and prove them; you get three TEST emails". The AI app then refused the install step without a reason, and nothing was installed. Do not get round that refusal; act on a fresh yes from Albert.
- **Q184: May the AI delete POP CRM's old database key from its server settings, now that the key is switched off?** Blocks the end of task 2. Recommendation: yes. Albert's earlier choice was "I create one new key for 127 and leave the old keys on".

**Not blocking:** none.

**Already settled, do not re-ask**
- 2026-12-24, Albert: "a new session to act as coordinator and have individual nested opus 5.6 low subsessions fix each". At most three at a time, never two on the same file.
- 2026-12-24, Albert: POP CRM's jobs get their own new database key. Done.
- 2026-12-25, Albert: approved opening the alert role's pull request and replacing the server's mail key. Both done.
- 2026-12-25, Albert: which staff's meetings enter the CRM (issue 178, another chat's work). Never ask it again from here.
- 2026-10-30, Albert: only checks that stop data damage or secret leaks may block a merge.

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, departments, programs, email routing, meeting notes, tasks and licensor approvals.

- **Website:** https://github.com/u2giants/popcrm-web (public, branch `main`), React and TypeScript. Live at https://crm.designflow.app, preview at https://crm-dev.designflow.app. A push of code to `main` releases it through GitHub Actions, GHCR and Coolify. https://crm.designflow.app/version.json shows the live commit.
- **Background work:** https://github.com/u2giants/popcrm-web/tree/main/workers. Five timer jobs run on the server `hetz` from a folder that follows `main` within about ten minutes. The always-on meetings and Ask AI service is `popcrm-worker` (Coolify), at https://crm-fireflies.designflow.app/health. Each release replaces it.
- **Data:** one Supabase database shared with sibling apps. Its structure belongs to https://github.com/popcre/shared-db.
- **Server settings:** https://github.com/u2giants/ansible.

## 2. What we set out to do, and why

An audit on December 24 found eleven faults against current best practice and wrote one complete plan per fault as a GitHub issue. This session was the coordinator: it started one nested chat per issue, checked each change itself, merged, released, proved each on the live app and closed the issue. The goal is all eleven closed with live proof. Issue 207 was found on the way and added.

Albert closed the whole tree on December 27, 2026 with `close-nested`, before the last four were finished.

## 3. Current state

**Checked on December 27, 2026, between 10:31 and 10:45 AM EST**
- Website and `popcrm-worker` both run 82f89dcf and answer normally.
- The last run of all five timer jobs succeeded, each after the old database keys were switched off.
- One server unit is marked failed: the job-failure mail notifier for the Outlook job, since December 12. Its mail key was old and was replaced on December 25. It is history, not a new fault.

### Landed

| Issue | Result | Pull requests |
|---|---|---|
| [126](https://github.com/u2giants/popcrm-web/issues/126) keep access after a failed profile check | closed, proven | [158](https://github.com/u2giants/popcrm-web/pull/158), [164](https://github.com/u2giants/popcrm-web/pull/164) |
| [129](https://github.com/u2giants/popcrm-web/issues/129) never lose a meeting at a restart | closed, proven | [177](https://github.com/u2giants/popcrm-web/pull/177), [179](https://github.com/u2giants/popcrm-web/pull/179), [180](https://github.com/u2giants/popcrm-web/pull/180) |
| [133](https://github.com/u2giants/popcrm-web/issues/133) one bad email no longer stops re-filing | closed, proven | [176](https://github.com/u2giants/popcrm-web/pull/176) |
| [135](https://github.com/u2giants/popcrm-web/issues/135) releases no longer cut off or hang | closed, proven | [169](https://github.com/u2giants/popcrm-web/pull/169) |
| [137](https://github.com/u2giants/popcrm-web/issues/137) checks run before a merge | closed, proven | [165](https://github.com/u2giants/popcrm-web/pull/165) |
| [142](https://github.com/u2giants/popcrm-web/issues/142) old searches stop | closed, proven | [174](https://github.com/u2giants/popcrm-web/pull/174) |
| [149](https://github.com/u2giants/popcrm-web/issues/149) first download halved | closed, proven | [167](https://github.com/u2giants/popcrm-web/pull/167) |
| [138](https://github.com/u2giants/popcrm-web/issues/138) steps 1 to 5 | live, proven; issue open | [170](https://github.com/u2giants/popcrm-web/pull/170), [172](https://github.com/u2giants/popcrm-web/pull/172), [181](https://github.com/u2giants/popcrm-web/pull/181), [185](https://github.com/u2giants/popcrm-web/pull/185), [205](https://github.com/u2giants/popcrm-web/pull/205) |
| [127](https://github.com/u2giants/popcrm-web/issues/127) steps 1 to 4, most of 5 | live, proven; issue open | [175](https://github.com/u2giants/popcrm-web/pull/175), [183](https://github.com/u2giants/popcrm-web/pull/183) |
| [140](https://github.com/u2giants/popcrm-web/issues/140) steps 1, 2 and 4 | live; step 4 proven on the live site; issue open | [204](https://github.com/u2giants/popcrm-web/pull/204), [209](https://github.com/u2giants/popcrm-web/pull/209) |

Issue [134](https://github.com/u2giants/popcrm-web/issues/134), another review's, is closed too (pull request [194](https://github.com/u2giants/popcrm-web/pull/194), built by another chat).

**Merged, NOT installed:** the failure alerts, [u2giants/ansible pull request 51](https://github.com/u2giants/ansible/pull/51), commit [f1cee649](https://github.com/u2giants/ansible/commit/f1cee649a18ae70edb95dd8592cdd92bbbc304f6). See task 1.
**Ready, NOT merged on purpose:** [pull request 208](https://github.com/u2giants/popcrm-web/pull/208). See task 3.
**Not started:** issues 146 and 207.

### Tree closed

| Session | Final state | Branches |
|---|---|---|
| Coordinator, "5. Best Practices & Language-Specific FIX CRM" (`local_8390d492-126d-4070-8b4d-662bc3a2e966`) | wrapped up | only this handoff's |
| CRM 127 (`local_5e9f228b-760d-4cae-8987-82c515f41180`) | wrapped up, idle | landed |
| CRM 138 (`local_a480e222-139b-44a0-8238-27295486277d`) | wrapped up, idle | landed |
| CRM 140 (`local_c3139b6c-b490-488a-96cd-dfb789cf2cfa`) | wrapped up, idle | landed, except `claude/crm-140-check-jobs`, kept for pull request 208 |
| CRM 126 (`local_9a9fc16e-7077-4c47-97d1-cec436073c6d`), 135 (`local_cc6cb63b-0d09-4a82-a93b-e5360d4c2d25`), 137 (`local_02da57f7-b7c6-466d-93e7-74daba5713e5`), 149 (`local_0c683758-14a3-4280-8d2b-9797c676192f`) | archived December 24 | landed |
| CRM 129 (`local_bb2d2adc-4706-41de-887a-6b90ee9804df`), 133 (`local_d7b5d81e-5040-4276-8a22-ef368593546f`), 134 (`local_a5d94ca4-19af-4ae3-b126-1917dbdfc0c9`), 142 (`local_f5968bce-eb19-4ee9-b8cd-06a6e1ae7069`) | archived December 26 | landed |

No database claim or lock is held by the coordinator (`ai-shared-db-closeout-check` passed), and CRM 127, 138 and 140 reported none.
**Child handoffs:** none were written; their remaining work is in the tasks below.

## Open tasks

Tasks 1 and 5 are independent. Tasks 2 and 3 wait for the check on issue 102. Task 4 waits for issue 97. Nothing was grouped: each task has its own outcome.

**The hold.** [Issue 102](https://github.com/u2giants/popcrm-web/issues/102) moves the background jobs to a tracked release. Its chat asked that **nothing touching `workers/`, `Dockerfile.worker` or `package-lock.json` be merged** until it posts its clean-day check there, due December 27 just after 1 PM EST. Read the last comments on issue 102 before starting task 2, 3 or 4. That chat is "3. Architecture & Design Review FIX CRM" (`local_3681c842-8df5-4ab2-b40e-9f5b462b364e`).

### Task 1. Issue 138: switch on the failure alerts and finish

- **Goal:** when a CRM screen or the always-on service breaks, Albert gets an email.
- **State:** the website cleans error reports and can send them, and the service can receive them; both are live. The website sends nothing yet. The server role that checks the service every five minutes and sends the emails is merged as f1cee649 and not installed. The production check (`ai-task-gates check --before production`) passed for that commit on December 26. The last run of the apply workflow is [51835750913](https://github.com/u2giants/ansible/actions/runs/51835750913) of December 25, which predates it.
- **Depends on:** Albert's yes to Q183. If his answer is B, skip step 3 and record that choice.
- **Next actions:**
  1. Fresh worktree of https://github.com/u2giants/ansible from `main`; read https://github.com/u2giants/ansible/blob/main/AGENTS.md. Run the production gate with Albert's exact words. Dispatch `gh workflow run apply.yml -R u2giants/ansible --ref main -f sha=<full SHA of current main> -f tags=popcrm_worker_notify,popcrm_service_watch`, then again with `tags=popcrm_service_watch_status`. *Worked when* the run log shows a real apply, the timer enabled and one check without errors.
  2. Dispatch once with `tags=popcrm_service_watch_drill`. *Worked when* exactly three TEST emails reach Albert: down, working again, one report.
  3. Prove that one job failure sends one email. As root on `hetz` (syntax not tried yet): `systemd-run --unit=popcrm-alert-proof --property=OnFailure=popcrm-worker-failure-notify@popcrm-alert-proof.service.service /bin/false`; then `systemctl show -p OnFailure` on the five `popcrm-*.service` jobs; then `systemctl reset-failed popcrm-alert-proof.service`. *Worked when* one email arrives and all five jobs name the alert.
  4. In [report.ts](https://github.com/u2giants/popcrm-web/blob/main/src/lib/report.ts) set `CLIENT_ERROR_URL` to `https://crm-fireflies.designflow.app/s/client-error`, and change the test "does nothing at all while there is no receiver" in [report.test.tsx](https://github.com/u2giants/popcrm-web/blob/main/src/lib/report.test.tsx), which expects null. One pull request, website only. *Worked when* one deliberate error on preview reaches the log without personal data and is emailed.
  5. Record the proof, update STATUS, check every box of the plan's definition of done.
- **Done when:** steps 1 to 5 are proven live and https://github.com/u2giants/popcrm-web/issues/138 is closed.
- **Resume from:** fresh from `main` in both repositories.
- **Traps:**
  - Merging in the ansible repository installs nothing. The apply refuses a SHA that is not the tip of `main`.
  - Always pass the tags: the default `phase1` applies every phase 1 role.
  - If the variable `ENABLE_AUTO_APPLY` is not `true` (it is today), the run is a dry run and still ends green. Read the log.
  - Reports from before the install are never emailed. The watch runs on the same server as the service, so it is silent if the whole server is down.
  - The reader sees standard output only, so worker log lines must keep going through [log.mjs](https://github.com/u2giants/popcrm-web/blob/main/workers/lib/log.mjs).
  - Do not touch the notifier's mail settings on the server.
  - When `popcrm-fireflies` is gone for good, take its line out of [the role's defaults](https://github.com/u2giants/ansible/blob/main/roles/popcrm_service_watch/defaults/main.yml).

### Task 2. Issue 127: finish the move to the new database keys

- **Goal:** POP CRM no longer holds or mentions the old Supabase keys.
- **State:** website, always-on service and all five timer jobs use the new keys ([proof](https://github.com/u2giants/popcrm-web/issues/127#issuecomment-8074925139)). The chat "Shared database keys" switched the old keys off for every application on December 26, 10:31 PM EST ([notice](https://github.com/u2giants/popcrm-web/issues/127#issuecomment-8111457568)); CRM jobs have run well since. The dead old line is still in the timer jobs' settings file on `hetz`.
- **Depends on:** the check on issue 102; Albert's yes to Q184 for action 1; a file turn for action 2.
- **Next actions:**
  1. Follow section D of [the step 5 comment](https://github.com/u2giants/popcrm-web/issues/127#issuecomment-8065633355): remove the old line, see one good run of each job, update the 1Password item it names, delete the backup made for this change. Its "going back" command no longer helps, because the old key is dead. Four older backups lie beside it (dated July 27, August 25, November 4 and November 24, 2026): look at which settings they hold, names only, before deciding. Tell the issue 102 chat before touching the file.
  2. Plan step 6: remove the old names. Drop the fallbacks in [supabase.ts](https://github.com/u2giants/popcrm-web/blob/main/src/lib/supabase.ts) and [worker-foundation.mjs](https://github.com/u2giants/popcrm-web/blob/main/workers/lib/worker-foundation.mjs); fill the publishable key in [.env.example](https://github.com/u2giants/popcrm-web/blob/main/.env.example). Search for `SUPABASE_SERVICE_ROLE_KEY` and `VITE_SUPABASE_ANON_KEY` outside `shared-db/`: 27 files today, including the release file, `Dockerfile`, tests and documents. **Keep** the website's refusal of server keys.
  3. Add the title of the 1Password item with id `o6w522qqu7h47lrzj2lazfltra` (POP CRM's own job key) to the title index in https://github.com/popcre/ai-devops/blob/main/skills/shared/secrets-to-1password/SKILL.md. Title only.
  4. Ask the "Shared database keys" chat to finish https://github.com/popcre/shared-db/issues/8320, whose table still shows December 24.
- **Done when:** the settings file holds no old key and all five jobs ran well after; only historical plans and handoffs, and the deliberate refusal of server keys, mention the old names; the release is live; https://github.com/u2giants/popcrm-web/issues/127 is closed.
- **Resume from:** fresh from `main`. Not beside another `workers/` change, such as [pull request 213](https://github.com/u2giants/popcrm-web/pull/213).

### Task 3. Issue 140: stricter code checks, steps 3 and 5

- **Goal:** the build catches type mistakes in the background jobs, and untyped values are gone.
- **State:** steps 1, 2 and 4 are live. Step 3 is [pull request 208](https://github.com/u2giants/popcrm-web/pull/208), head 7f0ca938, read and approved by the coordinator: the running code of the ten changed job files is identical to `main`, 344 worker tests passed, and a planted mistake was caught. It is mergeable. Step 5 is not started.
- **Next actions:**
  1. The issue 102 chat has agreed to read and merge 208 first after its check. See whether it did. If the check is posted and 208 is still open, ask that chat; merge it yourself only if it says so. *Worked when* 208 is merged and released.
  2. See one good run of each timer job after that and record it on the issue. *Worked when* all five are ticked there.
  3. Do step 5 after https://github.com/u2giants/popcrm-web/issues/107 is closed (open today). *Worked when* the plan's own check for step 5 passes.
- **Done when:** both steps are live and proven and https://github.com/u2giants/popcrm-web/issues/140 is closed.
- **Resume from:** `claude/crm-140-check-jobs` for step 3 (open pull request; do not delete it); fresh from `main` for step 5.
- **Not tried live in step 4:** drag-copy, saving several rows at once, and the buyer export. The first two write real data. Tests cover them.

### Task 4. Issue 146: replace three outside add-ons

- **Goal:** three add-ons that the platform already covers are gone.
- **State:** not started. The server runs Node 26.15.0, seen December 27, which settles part of step 1. The Node version inside the `popcrm-worker` image was not checked.
- **Depends on:** https://github.com/u2giants/popcrm-web/issues/97, whose [pull request 214](https://github.com/u2giants/popcrm-web/pull/214) is ready and waits for the check on issue 102. Both change `package-lock.json`.
- **Next action:** when 97 is closed, follow the plan from step 1.
- **Done when:** its STATUS table is complete and https://github.com/u2giants/popcrm-web/issues/146 is closed.
- **Resume from:** fresh from `main`.

### Task 5. Issue 207: search fails after 8 seconds when few emails match

- **Goal:** a rare word or a contact's full name is found in under 2 seconds.
- **State:** found on the live site December 25; not started. The likely cause, not proven, is that the read rule on `crm.email_message` works out a person's access again for every email.
- **Next action:** follow the issue. First prove the cause with before and after plans, as a signed-in member of staff, in a transaction that is rolled back. If the rule is not the cause, stop and say so on the issue.
- **Constraint:** the rule is database structure. The change goes through https://github.com/popcre/shared-db: load `shared-db-change` and claim the exact objects first. Who may see what must not change.
- **Done when:** all four boxes in https://github.com/u2giants/popcrm-web/issues/207 are ticked, with live proof, and it is closed.
- **Resume from:** fresh from `main` of popcre/shared-db.

## 4. What did not work, or was ruled out

- **Installing the alerts, December 26, about 7:20 PM EST:** one command that started the apply workflow and then read the server was refused by the AI app's permission system. The reason is unknown. It was not repeated and no other route was tried. A read-only check showed that no run had started.
- **The first clean day for issue 102:** started again because pull request 200 changed the service's code two hours before the day was complete. That is why the hold covers all of `workers/`.
- **Clicking through the live site too fast** gave false failures while pages were loading. Go step by step before calling something broken.
- **Trusting a job-failure email to arrive:** the alert of December 12 was refused by the mail service because the server held an old mail key, replaced December 25. No POP CRM alert has been seen to arrive since. Hence step 3 of task 1.
- Approaches rejected per issue are in section 7 of each plan.

## 5. Root causes and key findings

- The gateway log of the shared database shows which kind of key each request used; the query is in [the step 5 comment](https://github.com/u2giants/popcrm-web/issues/127#issuecomment-8065633355). It reaches back 24 hours only.
- `outlook_cursor_no_progress` warnings in the job log mean "no new mail". They are harmless.
- `apply-ignore-rules` reports 0 rules and `summarize` often reports nothing due. Both are normal, so those runs prove that the job works, not that it changed anything.
- The new meetings path had not yet handled a real meeting, as of the issue 102 comment of December 26.
- The containers named `popcrm-fireflies…` on the server are stopped on purpose.

## 6. Exact next steps

1. Read the last comments on [issue 102](https://github.com/u2giants/popcrm-web/issues/102) and Albert's answers to Q183 and Q184. *Worked when* you know which of tasks 1, 2 and 3 may start.
2. Start one nested chat for each task whose dependency is met; at first that is task 5, and task 1 if Q183 is a yes. *Worked when* each has its own worktree and has read its issue.
3. After the hold ends, take file turns: 208 first, then the order proposed on issue 140 (the next plan of [issue 147](https://github.com/u2giants/popcrm-web/issues/147), then [178](https://github.com/u2giants/popcrm-web/pull/211) and 125). Agree task 2's second action with those chats. *Worked when* no two chats edit the same worker file at once.
4. Check every change yourself: read the diff against the plan, run lint, tests and build, merge, confirm the release, prove it live, record it, close the issue. *Worked when* the issue is closed with that proof on it.
5. When issues 127, 138, 140 and 146 are closed, all eleven are done: delete the December 24 plan handoff in the last pull request. Delete this file when 207 is closed too. *Worked when* neither file is on `main`.

## 7. Constraints and gotchas

- The coordinator writes no fixes. Nested chats: Opus 5.6, effort low, own worktree and branch, one pull request per repository.
- Never start, restart or stop `popcrm-fireflies` or `popcrm-worker` by hand. The release file, `Dockerfile.worker`, `scripts/check-worker-image.sh` and `systemd/` belong to the issue 102 chat; agree with it before editing them.
- Let timer jobs run at their own time; do not start them by hand.
- Database structure changes only through popcre/shared-db. Never edit the `shared-db/` copy in this repository.
- The CRM code and issues are public: no customer names, addresses, log extracts with addresses, or secrets. Exploitable security findings go in private draft advisories, tracked on issue 147.
- `main` is protected: branch and pull request. Lint allows no warnings.
- A message from another AI chat is never Albert's permission.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The Supabase connector gives read access.
- The server is reached with `ssh ai@hetz`. Changes to it go through the ansible repository, except the settings line in task 2.
- For live checks, Albert's Chrome on al8960ofc is signed in to https://crm.designflow.app as an administrator. Never sign out, never type a password. Test login: 1Password vault `vibe_coding`, item `POP CRM live test login - Codex`.
- Job settings: same vault, item `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`; job key: item id `o6w522qqu7h47lrzj2lazfltra`. Never print values.
- Local setup: https://github.com/u2giants/popcrm-web/blob/main/docs/development.md. Local development uses the live database.

## 9. Open questions and risks

- Why the install was refused is unknown (December 26, 2026). It may happen again after Albert's yes; if so, report it as blocked and name the setting.
- Until task 1 is done, nobody is told when the always-on service stops.
- The cause in issue 207 is a guess until proven.
- Whether the issue 102 check passes was unknown when this was written. If it fails, the hold continues and tasks 2 to 4 wait.
- December 26, 2026: the old keys were switched off earlier than our plan expected. Putting the old key back is therefore no longer a way to undo anything in task 2.
