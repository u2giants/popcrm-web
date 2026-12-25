/**
 * @vitest-environment happy-dom
 *
 * Issue #114: changing a customer's logo.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { fakeCustomer, renderPage } from '@/test/renderPage'
import { CustomerLogoField } from './CustomerLogoField'
import { itemAt } from '@/test/itemAt'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const plain = fakeCustomer({ id: 'c1', name: 'Harbor Goods Inc.' })
const branded = { ...plain, logo_url: 'https://img.example/old.png' }

/** The file box is hidden behind the Upload button, so it has no role to find it by. */
function chooseFile(container: HTMLElement, file: File) {
  fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [file] } })
}

describe('CustomerLogoField', () => {
  it('an uploaded image becomes the logo', async () => {
    vi.mocked(api.uploadRetailerLogo).mockResolvedValue('https://img.example/new.png')
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['x'], 'mark.png', { type: 'image/png' }))

    expect(await screen.findByText('Logo uploaded')).toBeTruthy()
    expect(api.setRetailerLogo).toHaveBeenCalledWith('c1', 'https://img.example/new.png')
    const [customerId, file] = itemAt(vi.mocked(api.uploadRetailerLogo).mock.calls, 0)
    expect(customerId).toBe('c1')
    expect(file.name).toBe('harbor-goods-inc-mark.png')
  })

  it('a file that is not an image is refused', async () => {
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['x'], 'prices.csv', { type: 'text/csv' }))

    expect(await screen.findByText('Choose an image file')).toBeTruthy()
    expect(api.uploadRetailerLogo).not.toHaveBeenCalled()
  })

  it('an image over 5 MB is refused, and one of exactly 5 MB is not', async () => {
    const limit = 5 * 1024 * 1024
    vi.mocked(api.uploadRetailerLogo).mockResolvedValue('https://img.example/new.png')
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File([new Uint8Array(limit + 1)], 'big.png', { type: 'image/png' }))
    expect(await screen.findByText('Logo files must be 5 MB or smaller')).toBeTruthy()
    expect(api.uploadRetailerLogo).not.toHaveBeenCalled()

    chooseFile(container, new File([new Uint8Array(limit)], 'fits.png', { type: 'image/png' }))
    await waitFor(() => expect(api.uploadRetailerLogo).toHaveBeenCalledTimes(1))
  })

  it('a failed upload shows an error and changes nothing', async () => {
    vi.mocked(api.uploadRetailerLogo).mockRejectedValue(new Error('connection lost'))
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['x'], 'mark.png', { type: 'image/png' }))

    expect(await screen.findByText('Could not upload the logo')).toBeTruthy()
    expect(api.setRetailerLogo).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Upload logo' }).disabled).toBe(false),
    )
  })

  it('an image address can be saved, and a failed save keeps what was typed', async () => {
    vi.mocked(api.setRetailerLogo).mockRejectedValueOnce(new Error('connection lost'))
    renderPage(<CustomerLogoField customer={plain} />)
    fireEvent.click(screen.getByRole('button', { name: 'Use an image URL' }))
    const box = screen.getByRole('textbox', { name: 'Logo image URL' })
    fireEvent.change(box, { target: { value: ' https://img.example/typed.png ' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not save the logo')).toBeTruthy()
    expect((box as HTMLInputElement).value).toContain('typed.png')

    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Logo updated')).toBeTruthy()
    expect(api.setRetailerLogo).toHaveBeenLastCalledWith('c1', 'https://img.example/typed.png')
    expect(screen.queryByRole('textbox', { name: 'Logo image URL' })).toBeNull()
  })

  it('Remove clears the logo, and is offered only when there is one', async () => {
    const { rerender } = renderPage(<CustomerLogoField customer={plain} />)
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()

    rerender(<CustomerLogoField customer={branded} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    expect(await screen.findByText('Logo removed')).toBeTruthy()
    expect(api.setRetailerLogo).toHaveBeenCalledWith('c1', null)
  })
})
