---
issue: 244                            # done when a browser-checks run on main passes all four checks
status: OPEN
owner: unassigned (written by the session that built #145)
---
# Browser checks fail after every release: their stored test password is out of date

## 0. Business decisions only the owner can make

None. Nothing in this workstream needs the owner.

Already settled, do not re-ask: the browser checks are advisory and must never block a release (owner ruling 2026-10-30).

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, programs, incoming Outlook email and meeting notes. Website: https://github.com/u2giants/popcrm-web (public, branch `main`), React and TypeScript, live at https://crm.designflow.app, preview at https://crm-dev.designflow.app. Data is in one Supabase database shared with other POP apps.

## 2. What we set out to do, and why

https://github.com/u2giants/popcrm-web/issues/145: automatic tests must never contact a live website, and four short checks must open the preview in a real browser after each release, because sign-in and database permissions exist only there. It came from the code audit of December 24, 2026.

## 3. Current state

- **Tests stay offline: done and holding.** [Pull request 196](https://github.com/u2giants/popcrm-web/pull/196), merged and released. Code: [noNetwork.ts](https://github.com/u2giants/popcrm-web/blob/main/src/test/noNetwork.ts), [network.test.ts](https://github.com/u2giants/popcrm-web/blob/main/src/test/network.test.ts).
- **Browser checks: built, merged and running** ([pull request 203](https://github.com/u2giants/popcrm-web/pull/203)). Code: [live.spec.ts](https://github.com/u2giants/popcrm-web/blob/main/e2e/live.spec.ts), [browser-checks.yml](https://github.com/u2giants/popcrm-web/blob/main/.github/workflows/browser-checks.yml). They passed on every release from December 25, 3:09 PM EST to December 26, 8:37 PM EST.
- **Broken since December 27, 2026, about 10:49 AM EST:** the sign-in page check passes, and the three checks that sign in fail with "Failed: sign in with the test login" ([latest run](https://github.com/u2giants/popcrm-web/actions/runs/52902457768)). No release was blocked.
- Nothing is uncommitted or unpushed. No fix has been started.

## 4. What did not work, or was ruled out

- *The app is broken:* no. On December 31 the Overview check, run with the current 1Password password, passed on preview.
- *A code change broke it:* no. The first failing release does contain changes, but the same check file passes with the current password.
- `op read` with the item's field names fails ("too many matching fields"): the item has an empty and a filled copy of both username and password. Read the item as JSON and take the field with a value.

## 5. Root cause and key findings

- The 1Password item `POP CRM live test login - Codex` was changed on December 26 at 10:20 PM EST. The copy in the GitHub environment `browser-checks` (`E2E_EMAIL`, `E2E_PASSWORD`) is from December 25, 2:26 PM EST. Nothing updates it automatically.
- The [development guide](https://github.com/u2giants/popcrm-web/blob/main/docs/development.md), "Browser checks after a release", already says to update both when the password changes. That step was missed. Who changed the password was not looked up.
- The run log is public, so failures name only the step. That is on purpose.

## 6. Exact next steps

1. Copy the current username and password from the 1Password item into `E2E_EMAIL` and `E2E_PASSWORD` of the GitHub environment `browser-checks`: read the item as JSON, take the filled fields, and pipe each to `gh secret set <name> --env browser-checks`. *Worked when* `gh secret list --env browser-checks` shows today's date on both.
2. Start `browser-checks.yml` by hand on `main`. *Worked when* the run passes all four checks.
3. If a check still fails, read which step it names. "sign in" means the copy is still wrong; any other step is a real finding about the app and gets its own issue. *Worked when* the named step is explained on the issue.
4. Link the passing run on https://github.com/u2giants/popcrm-web/issues/244, close it, and delete this file. *Worked when* the issue is closed and this file is gone from `main`.

## 7. Constraints and gotchas

- Never print the password, put it in a command argument, or commit it. The repository and its run logs are public: no customer names, screenshots or traces.
- Do not change or reset the test login itself: other sessions use it.
- Do not make the checks required, and do not move them into `deploy.yml`: there they would delay the next release.
- The browser stops every request that could write. A new read-only database function must be added to `READ_ONLY_FUNCTIONS` in the check file, after confirming that it changes nothing.
- Sign GitHub posts with `$AI_GH_SIGNATURE`.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The login is in 1Password vault `vibe_coding`, item `POP CRM live test login - Codex`. Only `main` may use the `browser-checks` environment.
- To run the checks on a computer, set both values in the process and run `npm run test:live`; it needs Google Chrome.

## 9. Open questions and risks

- The same fault returns at the next password change unless both copies are updated together (noted 2026-12-31).
- The email list inside a customer's panel is not checked, because the write block also stops its lookup.
