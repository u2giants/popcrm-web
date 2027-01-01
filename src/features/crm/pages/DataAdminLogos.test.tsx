/**
 * @vitest-environment happy-dom
 *
 * Data Admin → Logos tab: rows take domain/logo_url from the brand feed
 * (merged by id onto picker customers), and every logo/domain save
 * invalidates the two feeds the tab reads (customerBrands + customerPicker).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CustomerBrand } from '@/features/crm/api'
import { LOGO_FILE_ACCEPT, LOGO_FILE_TYPE_MESSAGE } from '@/features/crm/logoRules'
import type { Customer } from '@/lib/types'

const toasts = { error: vi.fn(), success: vi.fn() }
vi.mock('sonner', () => ({ toast: toasts }))

const api = vi.hoisted(() => ({
  setCustomerLogo: vi.fn(),
  updateCustomer: vi.fn(),
  uploadCustomerLogo: vi.fn(),
}))
vi.mock('@/features/crm/api', () => api)
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

let pickerRows: Customer[] = []
let brandRows: CustomerBrand[] = []

function queryStub<T>(data: T) {
  return { data, isPending: false, isError: false, refetch: vi.fn() }
}

vi.mock('@/features/crm/queries', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/crm/queries')>(),
  useDepartmentsQuery: () => queryStub([]),
  useAllContactsQuery: () => queryStub([]),
  useCustomerPickerQuery: () => queryStub(pickerRows),
  useCustomerBrandsQuery: () => queryStub(brandRows),
  useCustomerBrandMap: () => new Map(brandRows.map((brand) => [brand.id, brand])),
}))

const { DataAdminPage } = await import('./DataAdminPage')
const { crmKeys } = await import('@/features/crm/queries')

function renderPage() {
  const client = new QueryClient()
  client.setQueryData(crmKeys.customerBrands(), brandRows)
  client.setQueryData(crmKeys.customers(-1), pickerRows)
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  return { ...render(<QueryClientProvider client={client}><DataAdminPage /></QueryClientProvider>), client, invalidate }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function pickerCustomer(overrides: Partial<Customer> & { id: string; name: string }): Customer {
  return {
    display_name: null,
    status: 'active',
    domain: null,
    logo_url: null,
    customer_status: null,
    chain_type: null,
    routing_aliases: null,
    is_potential: false,
    ...overrides,
  }
}

function seedCustomers(logoUrl: string | null = null) {
  pickerRows = [pickerCustomer({ id: 'c-orchard', name: 'Example Orchard' }), pickerCustomer({ id: 'c-acme', name: 'Acme Pty' })]
  brandRows = [
    { id: 'c-orchard', name: 'Example Orchard', display_name: null, domain: 'orchard.example', logo_url: logoUrl },
    { id: 'c-other', name: 'Gone Ltd', display_name: null, domain: 'gone.example', logo_url: null },
  ]
}

// Radix tabs activate on mousedown, not click.
function openLogosTab() {
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Logos' }))
}

function openLogoEditor(logoUrl?: string) {
  seedCustomers(logoUrl)
  const { container } = renderPage()
  openLogosTab()
  fireEvent.click(within(screen.getByText('orchard.example').closest('tr')!).getByRole('button', { name: 'Edit' }))
  return container.querySelector<HTMLInputElement>('input[type="file"]')!
}

describe('Data Admin Logos tab', () => {
  it('shows each picker customer the domain and source from the brand feed', () => {
    seedCustomers()
    renderPage()
    openLogosTab()

    // Brand row merged by id: real domain and token-based source.
    expect(screen.getByText('orchard.example')).toBeTruthy()
    expect(screen.getByText('Logo.dev token only')).toBeTruthy()
    // Picker-only customer keeps the fallback; brands rows without a picker row are not listed.
    expect(screen.getByText('Initials fallback')).toBeTruthy()
    expect(screen.queryByText('gone.example')).toBeNull()
  })

  it('invalidates customerBrands and customerPicker after every logo/domain save', async () => {
    seedCustomers()
    api.updateCustomer.mockResolvedValue(undefined)
    api.setCustomerLogo.mockResolvedValue(undefined)
    api.uploadCustomerLogo.mockResolvedValue('https://cdn.example/logos/orchard-logo.png')
    const { container, client, invalidate } = renderPage()
    const invalidationCount = (key: string) => invalidate.mock.calls.filter(([filters]) => filters?.queryKey?.[1] === key).length
    openLogosTab()

    fireEvent.click(within(screen.getByText('orchard.example').closest('tr')!).getByRole('button', { name: 'Edit' }))
    expect(screen.getByText('Edit Logo')).toBeTruthy()

    // Token-domain save.
    const tokenSection = screen.getByText('Token logo.dev domain').parentElement!
    fireEvent.change(within(tokenSection).getByRole('textbox'), { target: { value: 'new.example' } })
    fireEvent.click(within(tokenSection).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.updateCustomer).toHaveBeenCalledWith('c-orchard', { domain: 'new.example' }))
    await waitFor(() => expect(invalidationCount('customerBrands')).toBe(1))
    expect(invalidationCount('customerPicker')).toBe(1)
    expect(client.getQueryData<CustomerBrand[]>(crmKeys.customerBrands())?.[0]?.domain).toBe('new.example')

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Token logo domain saved'))

    // Full-logo URL save.
    const urlSection = screen.getByText('Full logo URL').parentElement!
    fireEvent.change(within(urlSection).getByPlaceholderText('https://...'), { target: { value: 'https://cdn.example/logo.png' } })
    fireEvent.click(within(urlSection).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.setCustomerLogo).toHaveBeenCalledWith('c-orchard', 'https://cdn.example/logo.png'))
    await waitFor(() => expect(invalidationCount('customerBrands')).toBe(2))
    expect(invalidationCount('customerPicker')).toBe(2)
    expect(client.getQueryData<CustomerBrand[]>(crmKeys.customerBrands())?.[0]?.logo_url).toBe('https://cdn.example/logo.png')
    expect(client.getQueryData<Customer[]>(crmKeys.customers(-1))?.[0]?.logo_url).toBe('https://cdn.example/logo.png')

    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Full logo saved'))

    // Full-logo upload.
    const file = new File([new Uint8Array([137, 80])], 'logo.png', { type: 'image/png' })
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    await waitFor(() => expect(api.uploadCustomerLogo).toHaveBeenCalledWith('c-orchard', expect.any(File)))
    await waitFor(() => expect(invalidationCount('customerBrands')).toBe(3))
    expect(invalidationCount('customerPicker')).toBe(3)
  })

  it('offers the shared logo file types in the file picker', () => {
    expect(openLogoEditor().accept).toBe(LOGO_FILE_ACCEPT)
  })

  it('refuses a file that is not a logo type, and uploads nothing', () => {
    const picker = openLogoEditor()
    fireEvent.change(picker, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } })

    expect(toasts.error).toHaveBeenCalledWith(LOGO_FILE_TYPE_MESSAGE)
    expect(api.uploadCustomerLogo).not.toHaveBeenCalled()
  })

  it('checks a typed address before saving it', async () => {
    openLogoEditor()
    const urlSection = screen.getByText('Full logo URL').parentElement!
    fireEvent.change(within(urlSection).getByPlaceholderText('https://...'), { target: { value: 'http://cdn.example/logo.png' } })
    fireEvent.click(within(urlSection).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Enter a full image address that starts with https://'))
    expect(api.setCustomerLogo).not.toHaveBeenCalled()
  })

  it('clears the logo when the logo address is blank', async () => {
    openLogoEditor('https://cdn.example/old.png')
    const section = screen.getByText('Full logo URL').parentElement!
    fireEvent.change(within(section).getByPlaceholderText('https://...'), { target: { value: '   ' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Full logo override cleared'))
    expect(api.setCustomerLogo).toHaveBeenCalledWith('c-orchard', null)
  })

  it('refuses the file when it exceeds 5 MB', () => {
    const picker = openLogoEditor()
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' })
    fireEvent.change(picker, { target: { files: [file] } })
    expect(toasts.error).toHaveBeenCalledWith('Logo files must be 5 MB or smaller')
    expect(api.uploadCustomerLogo).not.toHaveBeenCalled()
    expect(api.setCustomerLogo).not.toHaveBeenCalled()
  })

  it('asks for a domain when the domain text is invalid', () => {
    openLogoEditor()
    const section = screen.getByText('Token logo.dev domain').parentElement!
    fireEvent.change(within(section).getByRole('textbox'), { target: { value: 'not a domain' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    expect(toasts.error).toHaveBeenCalledWith('Enter a domain like example.com')
    expect(api.updateCustomer).not.toHaveBeenCalled()
  })

  it('clears the token domain with an empty string', async () => {
    openLogoEditor()
    const section = screen.getByText('Token logo.dev domain').parentElement!
    fireEvent.change(within(section).getByRole('textbox'), { target: { value: '   ' } })
    fireEvent.click(within(section).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Token logo domain saved'))
    expect(api.updateCustomer).toHaveBeenCalledWith('c-orchard', { domain: '' })
  })

})
