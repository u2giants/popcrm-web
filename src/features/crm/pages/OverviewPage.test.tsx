/**
 * @vitest-environment happy-dom
 *
 * Issue #114: the Overview keeps working when one of its lookups fails.
 */
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { expectKnownFault, renderPage } from '@/test/renderPage'
import { OverviewPage } from './OverviewPage'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const down = () => new Error('connection lost')

beforeEach(() => {
  vi.mocked(api.fetchOverviewCounts).mockResolvedValue({
    customers: 11,
    contacts: 22,
    openOpportunities: 33,
    meetings: 44,
    openTasks: 55,
    pendingApprovals: 66,
  })
  vi.mocked(api.fetchOverviewEmailCounts).mockResolvedValue({
    total: 100,
    needsRouting: 77,
    routed: 23,
    skipped: 0,
    companyOnly: 0,
    companyDept: 0,
    unrouted: 77,
    noCompany: 0,
    other: 0,
  })
  vi.mocked(api.fetchOverviewPipelineStages).mockResolvedValue([{ stage: 'BUYER_REVIEW', count: 5 }])
  vi.mocked(api.fetchOverviewEmailVolume).mockResolvedValue([{ weekStart: '2026-11-02', ingested: 9, routed: 4 }])
  vi.mocked(api.fetchOverviewRecentUnrouted).mockResolvedValue([
    { id: 'e1', subject: 'Swatch question', sender: 'dana@harbor.example', routing_status: 'UNROUTED' },
  ])
  vi.mocked(api.fetchOverviewRecentMeetings).mockResolvedValue([
    { id: 'm1', name: 'Showroom walk', date: '2026-11-03', company: null },
  ])
  vi.mocked(api.fetchOverviewPendingApprovals).mockResolvedValue([
    { id: 'a1', name: 'Lamp artwork', property_name: null, stage: 'Submitted', opportunity: null },
  ])
})

const lookups = [
  'fetchOverviewEmailCounts',
  'fetchOverviewPipelineStages',
  'fetchOverviewEmailVolume',
  'fetchOverviewRecentUnrouted',
  'fetchOverviewRecentMeetings',
  'fetchOverviewPendingApprovals',
] as const

/** The text each list panel shows when its own lookup worked. */
const panelText: Partial<Record<(typeof lookups)[number], string>> = {
  fetchOverviewRecentUnrouted: 'Swatch question',
  fetchOverviewRecentMeetings: 'Showroom walk',
  fetchOverviewPendingApprovals: 'Lamp artwork',
}

describe('OverviewPage', () => {
  it.each(lookups)('one failed panel does not blank the others: %s', async (failing) => {
    vi.mocked(api[failing]).mockRejectedValue(down())
    renderPage(<OverviewPage />)

    // Exactly one panel says so, and offers a retry.
    expect(await screen.findByText(/Could not load/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1)

    expect(screen.getByRole('button', { name: /^Customers\s*11$/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Approvals\s*66$/ })).toBeTruthy()
    for (const [lookup, text] of Object.entries(panelText)) {
      if (lookup === failing) expect(screen.queryByText(text)).toBeNull()
      else expect(await screen.findByText(text)).toBeTruthy()
    }
  })

  it('retrying a failed panel loads it', async () => {
    vi.mocked(api.fetchOverviewRecentMeetings).mockRejectedValueOnce(down())
    renderPage(<OverviewPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Showroom walk')).toBeTruthy()
    expect(screen.queryByText(/Could not load/)).toBeNull()
  })

  // The card keeps the "…" it shows while loading, so it never says the number
  // is unavailable. Recorded on issue #114.
  it('an unavailable count shows a dash, not zero (known fault: shows "…")', async () => {
    vi.mocked(api.fetchOverviewEmailCounts).mockRejectedValue(down())
    renderPage(<OverviewPage />)
    await screen.findByText(/Could not load/)

    const card = screen.getByRole('button', { name: /^Needs routing/ })
    expect(card.textContent).not.toMatch(/\d/)
    expect(screen.queryByText(/\d+ messages/)).toBeNull()
    expectKnownFault('issue #114', () => expect(card.textContent).toContain('—'))
  })
})
