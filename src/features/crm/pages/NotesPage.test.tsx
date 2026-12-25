/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Notes screen.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { fakeNote, findRow, mockCrmData, renderPage } from '@/test/renderPage'
import { NotesPage } from './NotesPage'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const notes = [
  fakeNote({ id: 'n1', title: 'Showroom visit', body: 'Walked the lamp wall' }),
  fakeNote({ id: 'n2', title: 'Weekly call', body: 'Discussed velvet cushions' }),
  fakeNote({ id: 'n3', title: 'Line review', body: 'Went well', action_items: 'Send swatches' }),
]

describe('NotesPage', () => {
  it.each([
    ['title', 'showroom', 'Showroom visit'],
    ['body', 'velvet', 'Weekly call'],
    ['action items', 'swatches', 'Line review'],
  ])('search covers title, body and action items: %s', async (_field, search, match) => {
    mockCrmData({ notes })
    renderPage(<NotesPage />)
    await findRow('Showroom visit')

    fireEvent.change(screen.getByRole('textbox', { name: /Search title, body/ }), { target: { value: search } })

    expect(screen.getByText(match)).toBeTruthy()
    for (const other of notes.filter((n) => n.title !== match)) {
      expect(screen.queryByText(other.title!)).toBeNull()
    }
  })

  it('a failed create shows an error', async () => {
    mockCrmData({ notes })
    vi.mocked(api.createNote).mockRejectedValue(new Error('connection lost'))
    renderPage(<NotesPage />)
    await findRow('Showroom visit')

    fireEvent.click(screen.getByRole('button', { name: 'New note' }))
    const dialog = await screen.findByRole('dialog', { name: 'New note' })
    fireEvent.change(within(dialog).getByPlaceholderText('Write a note…'), { target: { value: 'Call back Tuesday' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create note' }))

    expect(await screen.findByText('Could not create note')).toBeTruthy()
    expect(screen.getByText('connection lost')).toBeTruthy()
    // What was typed is kept, and the button works again.
    expect(within(dialog).getByDisplayValue('Call back Tuesday')).toBeTruthy()
    await waitFor(() =>
      expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Create note' }).disabled).toBe(false),
    )
  })

  it('a saved note appears in the list', async () => {
    mockCrmData({ notes })
    vi.mocked(api.createNote).mockImplementation(async (values) => {
      const saved = fakeNote({ id: 'n9', ...values })
      vi.mocked(api.fetchNotes).mockResolvedValue([saved, ...notes])
      return saved
    })
    renderPage(<NotesPage />)
    await findRow('Showroom visit')

    fireEvent.click(screen.getByRole('button', { name: 'New note' }))
    const dialog = await screen.findByRole('dialog', { name: 'New note' })
    fireEvent.change(within(dialog).getByPlaceholderText('Note title'), { target: { value: 'Fresh idea' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create note' }))

    expect(await findRow('Fresh idea')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
