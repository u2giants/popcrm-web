/**
 * @vitest-environment happy-dom
 *
 * Issue #130: a link names one record, so it must open that record or say what
 * became of it, whichever rows happen to be loaded.
 */
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Link } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RecordLinkNotice } from './components/RecordLinkNotice'
import { useRecordSelection } from './useRecordSelection'

interface Item {
  id: string
  name: string
}

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const one: Item = { id: uuid(1), name: 'Record one' }
const two: Item = { id: uuid(2), name: 'Record two' }
const three: Item = { id: uuid(3), name: 'Record three' }

const loadList = vi.fn<() => Promise<Item[]>>()
const fetchById = vi.fn<(id: string) => Promise<Item | null>>()
let queryClient: QueryClient

function Screen({ byId = true }: { byId?: boolean }) {
  const list = useQuery({ queryKey: ['list', 'all'], queryFn: loadList, staleTime: 30_000 })
  const [selected, , link] = useRecordSelection<Item>('item', list.data ?? [], {
    list,
    family: ['list'],
    fetchById: byId ? fetchById : undefined,
  })
  return (
    <>
      <RecordLinkNotice link={link} />
      <p>{selected ? `open: ${selected.name}` : 'nothing open'}</p>
      <Link to={`/?item=${three.id}`}>second link</Link>
    </>
  )
}

function open(id: string, props: { byId?: boolean } = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/?item=${id}`]}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  return render(<Screen {...props} />, { wrapper })
}

const openSecondLink = () => fireEvent.click(screen.getByText('second link'))

const MISSING = 'This record is no longer available.'
const FAILED = /Could not load this record/

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  loadList.mockResolvedValue([one])
  fetchById.mockResolvedValue(null)
})

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('opens a record that is not in the loaded rows', async () => {
  fetchById.mockResolvedValue(two)
  open(two.id)
  expect(await screen.findByText('open: Record two')).toBeTruthy()
  expect(fetchById).toHaveBeenCalledTimes(1)
  expect(fetchById).toHaveBeenCalledWith(two.id)
  expect(screen.queryByRole('status')).toBeNull()
})

it('makes no extra request when the row is loaded', async () => {
  open(one.id)
  expect(await screen.findByText('open: Record one')).toBeTruthy()
  expect(fetchById).not.toHaveBeenCalled()
  expect(loadList).toHaveBeenCalledTimes(1)
})

it('says the record is no longer available', async () => {
  open(two.id)
  expect(await screen.findByText(MISSING)).toBeTruthy()
  expect(screen.getByText('nothing open')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByText(MISSING)).toBeNull()
})

it('does not send a malformed id', async () => {
  open('not-an-id')
  expect(await screen.findByText(MISSING)).toBeTruthy()
  expect(fetchById).not.toHaveBeenCalled()
})

it('says it could not load, not that it is missing', async () => {
  fetchById.mockRejectedValueOnce(new Error('offline'))
  open(two.id)
  expect(await screen.findByText(FAILED)).toBeTruthy()
  expect(screen.queryByText(MISSING)).toBeNull()

  fetchById.mockResolvedValue(two)
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('open: Record two')).toBeTruthy()
})

it('ignores the older answer', async () => {
  let answerTwo: (row: Item) => void = () => {}
  fetchById.mockImplementation((id) =>
    id === two.id ? new Promise((resolve) => { answerTwo = resolve }) : Promise.resolve(three),
  )
  open(two.id)
  await waitFor(() => expect(fetchById).toHaveBeenCalledWith(two.id))
  openSecondLink()
  expect(await screen.findByText('open: Record three')).toBeTruthy()

  await act(async () => answerTwo(two))
  expect(screen.getByText('open: Record three')).toBeTruthy()
})

it('keeps the panel open when the record leaves the rows, and closes it if it was removed', async () => {
  let answer: (row: Item | null) => void = () => {}
  fetchById.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
  open(one.id)
  expect(await screen.findByText('open: Record one')).toBeTruthy()

  act(() => void queryClient.setQueryData(['list', 'all'], []))
  await waitFor(() => expect(fetchById).toHaveBeenCalledTimes(1))
  expect(screen.getByText('open: Record one')).toBeTruthy()

  await act(async () => answer(null))
  expect(await screen.findByText(MISSING)).toBeTruthy()
  expect(screen.getByText('nothing open')).toBeTruthy()
})

it('without a single read, loads the list again before saying a record is missing', async () => {
  queryClient.setQueryData(['list', 'all'], [one])
  loadList.mockResolvedValue([one, two])
  open(two.id, { byId: false })
  expect(await screen.findByText('open: Record two')).toBeTruthy()
  expect(loadList).toHaveBeenCalledTimes(1)

  openSecondLink()
  expect(await screen.findByText(MISSING)).toBeTruthy()
})

it('without a single read, a failed list is not a missing record', async () => {
  loadList.mockRejectedValue(new Error('offline'))
  open(two.id, { byId: false })
  expect(await screen.findByText(FAILED)).toBeTruthy()
  expect(screen.queryByText(MISSING)).toBeNull()
})
