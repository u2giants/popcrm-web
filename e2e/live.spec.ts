/**
 * Four read-only checks of the running preview in a real browser (issue #145).
 *
 * They see what the unit tests cannot: sign-in, database permissions and page
 * headers. Preview shows live data, and this repository and its run logs are
 * public, so:
 * - every request that could change a record is stopped in the browser;
 * - a failure prints only the name of the step, never Playwright's own message,
 *   which can quote names and addresses from the page;
 * - no screenshot, trace or video is kept (playwright.config.ts).
 */
import { expect, test, type Page } from '@playwright/test'

/** Runs one step. On failure it reports only the step's name. */
async function step(name: string, run: () => Promise<unknown>) {
  try {
    await run()
  } catch {
    throw new Error(`Failed: ${name}. Details are left out because this log is public.`)
  }
}

/** Sign-in and database reads pass; anything that could write is stopped. */
async function blockWrites(page: Page) {
  await page.route('**/*', async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const reads = ['GET', 'HEAD', 'OPTIONS'].includes(request.method())
    const signIn = pathname === '/auth/v1/token'
    if (reads || signIn || READ_ONLY_FUNCTIONS.some((name) => pathname === `/rest/v1/rpc/${name}`)) {
      await route.continue()
    } else {
      blocked.add(`${request.method()} ${pathname}`)
      await route.abort()
    }
  })
}

// Database functions these screens call to read. Each was checked in the
// database on 2026-12-25; add one only after checking that it changes nothing.
const READ_ONLY_FUNCTIONS = [
  'current_user_profile',
  'crm_customer_counts',
  'crm_customer_segment_counts',
  'crm_customer_segment_list',
  'crm_email_routing_stage_counts',
  'crm_email_routing_stage_page',
  'crm_overview_counts',
  'crm_overview_email_counts',
  'crm_overview_email_volume',
  'crm_overview_pending_approvals',
  'crm_overview_pipeline_stages',
  'crm_overview_recent_meetings',
  'crm_overview_recent_unrouted',
]
const blocked = new Set<string>()

async function signIn(page: Page) {
  await blockWrites(page)
  await step('sign in with the test login', async () => {
    await page.goto('/')
    await page.getByLabel('Email').fill(process.env.E2E_EMAIL ?? '')
    await page.getByLabel('Password').fill(process.env.E2E_PASSWORD ?? '')
    await page.getByRole('button', { name: 'Sign in with email' }).click()
    await expect(page.getByRole('button', { name: /^Search customers/ })).toBeVisible()
  })
}

test.beforeAll(() => {
  if (!process.env.E2E_EMAIL || !process.env.E2E_PASSWORD) {
    throw new Error('Set E2E_EMAIL and E2E_PASSWORD to the test login (docs/development.md).')
  }
})

test.afterEach(() => {
  if (blocked.size) console.log(`Stopped in the browser: ${[...blocked].join(', ')}`)
  blocked.clear()
})

test('the sign-in page appears', async ({ page }) => {
  await blockWrites(page)
  await step('open the sign-in page', async () => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Continue with Microsoft' })).toBeVisible()
  })
})

test('Overview shows numbers', async ({ page }) => {
  await signIn(page)
  for (const card of ['Customers', 'Contacts', 'Meetings']) {
    await step(`the ${card} number is above zero`, () =>
      expect(page.getByRole('main').getByRole('button', { name: new RegExp(`^${card}\\s*[1-9]`) })).toBeVisible(),
    )
  }
  await step('the email numbers loaded', () =>
    expect(page.getByRole('main').getByRole('button', { name: /^Needs routing\s*\d/ })).toBeVisible(),
  )
})

test('search opens a customer', async ({ page }) => {
  await signIn(page)
  await step('search finds a customer', async () => {
    await page.getByRole('button', { name: /^Search customers/ }).click()
    await page.getByPlaceholder(/^Search customers/).fill('a')
    const group = page.getByRole('dialog').locator('div', { has: page.getByText('Customers', { exact: true }) }).last()
    await group.getByRole('button').first().click()
  })
  await step('the customer opens', async () => {
    await expect(page).toHaveURL(/\/customers\?retailer=/)
    await expect(page.getByPlaceholder(/^Search customers/)).toBeHidden()
    await expect(page.getByRole('dialog').getByRole('heading').first()).toBeVisible()
  })
})

test('Email Routing shows rows', async ({ page }) => {
  await signIn(page)
  await step('at least one email row is listed', async () => {
    await page.goto('/email')
    // The other tabs empty as staff route email; this one always holds some.
    await page.getByRole('tab', { name: /^Skipped/ }).click()
    await page.getByRole('button', { name: 'Show non-customer senders' }).click()
    await expect(page.locator('table tbody tr button').first()).toBeVisible()
  })
})
