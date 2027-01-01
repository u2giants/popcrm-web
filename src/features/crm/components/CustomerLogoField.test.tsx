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
    vi.mocked(api.uploadCustomerLogo).mockResolvedValue('https://img.example/new.png')
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['x'], 'mark.png', { type: 'image/png' }))

    expect(await screen.findByText('Logo uploaded')).toBeTruthy()
    expect(api.setCustomerLogo).toHaveBeenCalledWith('c1', 'https://img.example/new.png')
    const [customerId, file] = itemAt(vi.mocked(api.uploadCustomerLogo).mock.calls, 0)
    expect(customerId).toBe('c1')
    expect(file.name).toBe('harbor-goods-inc-mark.png')
  })

  it('a file that is not an image is refused', async () => {
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['x'], 'prices.csv', { type: 'text/csv' }))

    expect(await screen.findByText('Choose a PNG, JPEG or WebP image')).toBeTruthy()
    expect(api.uploadCustomerLogo).not.toHaveBeenCalled()
  })

  it('svg upload refused', async () => {
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }))

    expect(await screen.findByText('Choose a PNG, JPEG or WebP image')).toBeTruthy()
    expect(api.uploadCustomerLogo).not.toHaveBeenCalled()
  })

  it('oversize upload refused', async () => {
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File([new Uint8Array(20 * 1024 * 1024)], 'logo.png', { type: 'image/png' }))

    expect(await screen.findByText('Logo files must be 5 MB or smaller')).toBeTruthy()
    expect(api.uploadCustomerLogo).not.toHaveBeenCalled()
  })

  it.each([
    ['non-https logo url refused', 'javascript:alert(1)'],
    ['plain http logo url refused', 'http://img.example/logo.png'],
    ['malformed logo url refused', 'not a url'],
  ])('%s', async (_name, typed) => {
    renderPage(<CustomerLogoField customer={plain} />)
    fireEvent.click(screen.getByRole('button', { name: 'Use an image URL' }))
    const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Logo image URL' })
    fireEvent.change(box, { target: { value: typed } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Enter a full image address that starts with https://')).toBeTruthy()
    expect(api.setCustomerLogo).not.toHaveBeenCalled()
    expect(box.value).toBe(typed)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save' }).disabled).toBe(false)
  })

  it.each([
    ['is saved when it opens as an image', 'onload', true],
    ['is refused when it does not', 'onerror', false],
  ] as const)('an address without an image ending %s', async (_name, event, saved) => {
    vi.stubGlobal('Image', class {
      onload = () => undefined
      onerror = () => undefined
      set src(_url: string) {
        queueMicrotask(() => this[event]())
      }
    })
    try {
      renderPage(<CustomerLogoField customer={plain} />)
      fireEvent.click(screen.getByRole('button', { name: 'Use an image URL' }))
      fireEvent.change(screen.getByRole('textbox', { name: 'Logo image URL' }), { target: { value: 'https://img.example/logo?id=7' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByText(saved ? 'Logo updated' : 'That address did not open as an image')).toBeTruthy()
      expect(api.setCustomerLogo).toHaveBeenCalledTimes(saved ? 1 : 0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('an image over 5 MB is refused, and one of exactly 5 MB is not', async () => {
    const limit = 5 * 1024 * 1024
    vi.mocked(api.uploadCustomerLogo).mockResolvedValue('https://img.example/new.png')
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File([new Uint8Array(limit + 1)], 'big.png', { type: 'image/png' }))
    expect(await screen.findByText('Logo files must be 5 MB or smaller')).toBeTruthy()
    expect(api.uploadCustomerLogo).not.toHaveBeenCalled()

    chooseFile(container, new File([new Uint8Array(limit)], 'fits.png', { type: 'image/png' }))
    await waitFor(() => expect(api.uploadCustomerLogo).toHaveBeenCalledTimes(1))
  })

  it('a failed upload shows an error and changes nothing', async () => {
    vi.mocked(api.uploadCustomerLogo).mockRejectedValue(new Error('connection lost'))
    const { container } = renderPage(<CustomerLogoField customer={plain} />)

    chooseFile(container, new File(['x'], 'mark.png', { type: 'image/png' }))

    expect(await screen.findByText('Could not upload the logo')).toBeTruthy()
    expect(api.setCustomerLogo).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Upload logo' }).disabled).toBe(false),
    )
  })

  it('an image address can be saved, and a failed save keeps what was typed', async () => {
    vi.mocked(api.setCustomerLogo).mockRejectedValueOnce(new Error('connection lost'))
    renderPage(<CustomerLogoField customer={plain} />)
    fireEvent.click(screen.getByRole('button', { name: 'Use an image URL' }))
    const box = screen.getByRole('textbox', { name: 'Logo image URL' })
    fireEvent.change(box, { target: { value: ' https://img.example/typed.png ' } })

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not save the logo')).toBeTruthy()
    expect((box as HTMLInputElement).value).toContain('typed.png')

    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Logo updated')).toBeTruthy()
    expect(api.setCustomerLogo).toHaveBeenLastCalledWith('c1', 'https://img.example/typed.png')
    expect(screen.queryByRole('textbox', { name: 'Logo image URL' })).toBeNull()
  })

  it('Remove clears the logo, and is offered only when there is one', async () => {
    const { rerender } = renderPage(<CustomerLogoField customer={plain} />)
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()

    rerender(<CustomerLogoField customer={branded} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

    expect(await screen.findByText('Logo removed')).toBeTruthy()
    expect(api.setCustomerLogo).toHaveBeenCalledWith('c1', null)
  })
})
