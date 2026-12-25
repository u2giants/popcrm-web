/**
 * @vitest-environment happy-dom
 *
 * #117: the buyer Excel import asks in the shared dialog, not a browser pop-up.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

type Upload = { file: File; confirmChanges: (count: number) => Promise<boolean> }
const { answered, reportError, toastError } = vi.hoisted(() => ({ answered: vi.fn(), reportError: vi.fn(), toastError: vi.fn() }))
vi.mock('@/lib/report', () => ({ reportError }))
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('../buyerExcel', () => ({
  exchange: async (upload?: Upload) => {
    if (!upload) throw new Error('Unable to export')
    answered(await upload.confirmChanges(2))
  },
}))

const { BuyerExcelActions } = await import('./BuyerExcelActions')

afterEach(() => {
  cleanup()
  answered.mockReset()
})

it.each([
  ['Cancel', false],
  ['Update departments', true],
])('%s answers the import with %s', async (button, expected) => {
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}><BuyerExcelActions /></QueryClientProvider>,
  )
  const input = container.querySelector('input[type=file]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['x'], 'buyers.xlsx')] } })

  expect(await screen.findByText('This changes the department of 2 buyers.')).toBeTruthy()
  expect(answered).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: button }))

  await waitFor(() => expect(answered).toHaveBeenCalledWith(expected))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('shows and reports an export that failed (#140)', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  render(<QueryClientProvider client={new QueryClient()}><BuyerExcelActions /></QueryClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Export buyers' }))

  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Unable to export'))
  expect(reportError).toHaveBeenCalledWith('BuyerExcelActions.run', expect.any(Error))
})
