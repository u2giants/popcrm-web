---
issue: none        # eleven issues carry this work; done when #126, #127, #129, #133, #135, #137, #138, #140, #142, #146 and #149 are all closed with live proof
status: OPEN
owner: next implementing session (written by claude/elated-bartik-bb6d10)
---

# Handoff: best-practices audit of POP CRM, eleven planned fixes, none started

## 0. BUSINESS DECISIONS ONLY THE OWNER CAN MAKE

None. Nothing here needs the owner before work starts.

Already settled, do not re-ask:
- 2026-10-30, Albert: only checks that stop data damage or secret leaks may block a merge. The new pull-request checks (issue 137) are therefore advisory.
- 2026-10-27, Albert: an email domain belongs to a customer only when it equals that customer's domain or is a subdomain of it, and exactly one customer matches ([customer lifecycle](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#customer-lifecycle)). Used by issue 99, not by the plans here.

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, departments, programs, email routing, meeting notes, tasks and licensor approvals.

- Website: https://github.com/u2giants/popcrm-web (public, branch `main`), React and TypeScript, live at https://crm.designflow.app, preview https://crm-dev.designflow.app. A push to `main` releases it through GitHub Actions, GHCR and Coolify.
- Background jobs: https://github.com/u2giants/popcrm-web/tree/main/workers, run by timers on the server `hetz`, plus an always-on service at https://crm-fireflies.designflow.app/health.
- Data: one Supabase database shared with sibling apps. Its structure belongs to https://github.com/popcre/shared-db.

## 2. What we set out to do, and why

Albert asked for a review against current best practice and idiomatic patterns (outdated features, misuse of the language, missing modern patterns, settings and secrets, logging), findings listed by severity with modern alternatives, and one complete fix plan per finding as a GitHub issue. No fixes were asked for.

## 3. Current state

- Review complete at commit [`b5db990d`](https://github.com/u2giants/popcrm-web/commit/b5db990dc8d9856304f9b34ecff7d98dd024cd7e). Later commits seen were documents and automatic shared-db copies.
- Eleven plans are filed, all labelled `audit-2026-12`. **No fix has been started**: no code, setting, data or database object was changed.
- At that commit lint was clean, the build passed, and 510 tests passed.

| Issue | Severity | Priority | Subject |
|---|---|---|---|
| https://github.com/u2giants/popcrm-web/issues/126 | High | P1 | One failed profile check drops a person's access |
| https://github.com/u2giants/popcrm-web/issues/127 | High | P2 | Move off the old Supabase keys |
| https://github.com/u2giants/popcrm-web/issues/129 | Medium | P2 | A Fireflies meeting can be lost at a restart |
| https://github.com/u2giants/popcrm-web/issues/133 | Medium | P2 | One unreadable email stops the re-filing job |
| https://github.com/u2giants/popcrm-web/issues/137 | Medium | P2 | Checks do not run on pull requests |
| https://github.com/u2giants/popcrm-web/issues/138 | Medium | P2 | Failures in the browser are invisible |
| https://github.com/u2giants/popcrm-web/issues/149 | Medium | P2 | A developer test page doubles the first download |
| https://github.com/u2giants/popcrm-web/issues/140 | Medium | P3 | Stricter lint and type checks |
| https://github.com/u2giants/popcrm-web/issues/135 | Low | P3 | Releases can be cut off or hang |
| https://github.com/u2giants/popcrm-web/issues/142 | Low | P3 | Old searches keep running |
| https://github.com/u2giants/popcrm-web/issues/146 | Low | P3 | Replace three outside add-ons |

Findings of this audit that other reviews of the same day also found, and that are **planned in their issues**:

| Finding | Planned in |
|---|---|
| Email filed under the wrong customer | https://github.com/u2giants/popcrm-web/issues/99 |
| Database copies trigger live releases | https://github.com/u2giants/popcrm-web/issues/101 |
| Version stamp renames unchanged files | https://github.com/u2giants/popcrm-web/issues/121 |
| Screens show old values after a change | https://github.com/u2giants/popcrm-web/issues/103 |
| Packages with published fixes | https://github.com/u2giants/popcrm-web/issues/97 |
| Content policy only reports | https://github.com/u2giants/popcrm-web/issues/96 |
| Untyped database calls | https://github.com/u2giants/popcrm-web/issues/107 |
| Program window and keyboard use | https://github.com/u2giants/popcrm-web/issues/117 |
| Skip-rule job overwrites a person's choice (our 131, closed as a duplicate) | https://github.com/u2giants/popcrm-web/issues/136 |
| Tests reach a live site (our 144, closed as a duplicate) | https://github.com/u2giants/popcrm-web/issues/145 |
| Order of Fireflies retries | https://github.com/u2giants/popcrm-web/issues/134 |

## 4. What did not work, or was ruled out

- No fix was tried. Each plan's section 7 lists the approaches rejected and why.
- Looked at and dropped as findings: compression works on the live site; the quarantine for unreadable Outlook mail recovers after an outage; nginx running as root is a locked decision from issue 72.
- `npm audit fix --force` is not a way out: it would downgrade ExcelJS to 1.7.0.

## 5. Root causes and key findings

- Issue 126: the fix for issue 42 compares the CRM profile id with the sign-in id. A read-only production count found 41 linked profiles and none where they are equal. The tests used one value for both, so they passed.
- Issue 127: Supabase's documentation says the old keys are deprecated in early 2027; an official discussion says late 2026, unconfirmed. Sibling apps share the project, so the old keys must stay on until all have moved.
- Issues 129 and 133 were found in https://github.com/u2giants/popcrm-web/blob/b5db990dc8d9856304f9b34ecff7d98dd024cd7e/workers/crm-worker-supabase.mjs. 133 was proven with a throwaway test; 129 by reading only.

## 6. Exact next steps

1. Do issue 126 first, then 149: both are small, affect everyone who signs in, and depend on nothing.
2. Then 133 and 129. Do 134 directly before or after 129, because both change the same function.
3. Do step 1 of issue 127 soon even if the rest waits: it finds out which keys are in use and starts the shared card.
4. Issues 101, 121, 135 and 137 all edit the release workflow. Do them one at a time, 101 first.
5. Do 140 after 107, and 146 after 97. The rest are independent.

You will know a step worked when that issue's own "You'll know it worked when" line is met and its STATUS table cites the evidence.

## 7. Constraints and gotchas

- Each issue is self-contained. Read its STATUS table first and do not re-plan.
- Worker changes reach production only after the host folder is updated and the container restarted ([quirks](https://github.com/u2giants/popcrm-web/blob/main/docs/quirks.md)).
- Several sessions may work here at once. Check for an open branch or pull request on the same file first.
- This repository is public: no customer names, addresses or secrets.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The Supabase connector gives read access.
- Live test login: 1Password vault `vibe_coding`, item `POP CRM live test login - Codex`. Worker settings: same vault, item `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`. Never print values.
- Local setup: https://github.com/u2giants/popcrm-web/blob/main/docs/development.md. Local development uses the live database.

## 9. Open questions and risks

- What kind of key the host uses today, and which Node version it runs, were not checked. Issues 127 and 146 start with that.
- How often staff meet the fault in issue 126 is unknown, because nothing records browser errors (issue 138).
- Whether Fireflies resends a webhook after a refusal is unverified. The plan in issue 129 is safe either way.
