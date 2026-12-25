/**
 * @vitest-environment happy-dom
 *
 * Spreadsheet drag-to-copy fill. While dragging the fill handle, every mouse
 * move used to call setFill with a fresh object even when the hovered row had
 * not changed, re-rendering the whole table on each move. The guard returns the
 * previous state object for an unchanged row index, and React then skips the
 * re-render — observable here as the cell renderer not being called again
 * (issue #46).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { DataTable, type Column } from './DataTable'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

type Row = { id: string; name: string; status: string }

const ROWS: Row[] = [
  { id: '1', name: 'Alpha', status: 'NEW' },
  { id: '2', name: 'Bravo', status: 'NEW' },
  { id: '3', name: 'Charlie', status: 'ACTIVE' },
]

// Render probe: called once per row on every re-render of the body.
const nameCell = vi.fn((r: Row) => r.name)

const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Name', sortValue: (r) => r.name, cell: nameCell },
  {
    key: 'status',
    header: 'Status',
    sortValue: (r) => r.status,
    editValue: (r) => r.status,
    editOptions: [
      { value: 'NEW', label: 'New' },
      { value: 'ACTIVE', label: 'Active' },
    ],
    cell: (r) => r.status,
  },
]

const rowTd = (index: number) => document.querySelector(`td[data-row-index="${index}"]`) as HTMLElement

// The fill handle of the first row's editable cell.
const fillHandle = () => screen.getAllByRole('button', { name: 'Drag to copy down' })[0]

describe('DataTable drag-fill state', () => {
  afterEach(() => {
    cleanup()
    nameCell.mockClear()
    vi.restoreAllMocks()
  })

  it('mouse moves over the same row do not change the fill state', () => {
    render(<DataTable rows={ROWS} columns={COLUMNS} getRowId={(r) => r.id} onCellEdit={vi.fn()} />)
    const elementFromPoint = vi.spyOn(document, 'elementFromPoint')

    fireEvent.mouseDown(fillHandle())
    // The mousedown itself starts a fill, which re-renders once.
    const afterDown = nameCell.mock.calls.length
    expect(afterDown).toBeGreaterThan(0)

    // Same row index: setFill must return the previous object. React may still
    // render once before bailing on a same-value update, so absorb that first
    // move — every further move over the same row must be a no-op.
    elementFromPoint.mockReturnValue(rowTd(0))
    fireEvent.mouseMove(window, { clientX: 10, clientY: 10 })
    const settled = nameCell.mock.calls.length
    fireEvent.mouseMove(window, { clientX: 11, clientY: 11 })
    fireEvent.mouseMove(window, { clientX: 12, clientY: 12 })
    expect(nameCell.mock.calls.length).toBe(settled)

    // A different row index still updates the fill (and re-renders).
    elementFromPoint.mockReturnValue(rowTd(2))
    fireEvent.mouseMove(window, { clientX: 20, clientY: 20 })
    expect(nameCell.mock.calls.length).toBeGreaterThan(afterDown)

    fireEvent.mouseUp(window)
  })

  it('a drag over the source row only writes nothing, a drag to another row copies the value', async () => {
    // Source row 1 (NEW); hovering row 1 itself keeps the range at one row,
    // whose value already equals the copied one, so nothing is written.
    const stationary = vi.fn()
    render(<DataTable rows={ROWS} columns={COLUMNS} getRowId={(r) => r.id} onCellEdit={stationary} />)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(rowTd(0))
    fireEvent.mouseDown(fillHandle())
    fireEvent.mouseMove(window, { clientX: 10, clientY: 10 })
    fireEvent.mouseUp(window)
    expect(stationary).not.toHaveBeenCalled()
    cleanup()
    nameCell.mockClear()

    // Dragging down to row 3 copies NEW over Charlie's ACTIVE.
    const copied = vi.fn()
    render(<DataTable rows={ROWS} columns={COLUMNS} getRowId={(r) => r.id} onCellEdit={copied} />)
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(rowTd(2))
    fireEvent.mouseDown(fillHandle())
    fireEvent.mouseMove(window, { clientX: 20, clientY: 20 })
    fireEvent.mouseUp(window)
    await vi.waitFor(() => expect(copied).toHaveBeenCalledTimes(1))
    expect(copied).toHaveBeenCalledWith(ROWS[2], 'status', 'NEW')
  })
})

// Issue #115: a drag-copy over several rows is a bulk edit, not N single edits.
describe('DataTable drag-copy over several rows', () => {
  const MANY: Row[] = [
    { id: '1', name: 'Alpha', status: 'NEW' },
    { id: '2', name: 'Bravo', status: 'ACTIVE' },
    { id: '3', name: 'Charlie', status: 'ACTIVE' },
    { id: '4', name: 'Delta', status: 'NEW' },
    { id: '5', name: 'Echo', status: 'ACTIVE' },
    { id: '6', name: 'Foxtrot', status: 'ACTIVE' },
  ]

  /** Presses the first row's handle and hovers another row, without letting go. */
  function dragTo(index: number) {
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(rowTd(index))
    fireEvent.mouseDown(fillHandle())
    fireEvent.mouseMove(window, { clientX: 20, clientY: 20 })
  }

  function renderMany(onCellEdit: (row: Row) => Promise<void>, selectable = false) {
    return render(
      <DataTable rows={MANY} columns={COLUMNS} getRowId={(r) => r.id} onCellEdit={onCellEdit} selectable={selectable} />,
    )
  }

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('a drag-copy over several rows shows one summary', async () => {
    const onCellEdit = vi.fn(async () => {})
    renderMany(onCellEdit)
    dragTo(4)
    fireEvent.mouseUp(window)

    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(toast.success).toHaveBeenCalledWith('Set 3 rows to New')
    // Delta already has the value and Foxtrot was not dragged over.
    expect(onCellEdit.mock.calls).toEqual([
      [MANY[1], 'status', 'NEW', { bulk: true }],
      [MANY[2], 'status', 'NEW', { bulk: true }],
      [MANY[4], 'status', 'NEW', { bulk: true }],
    ])
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('only a drag-copy over several rows runs as one job (issue #119)', async () => {
    let jobs = 0
    const runBulk = <R,>(job: () => Promise<R>) => { jobs++; return job() }
    const onCellEdit = vi.fn(async () => {})
    render(<DataTable rows={MANY} columns={COLUMNS} getRowId={(r) => r.id} onCellEdit={onCellEdit} runBulk={runBulk} />)
    dragTo(1)
    fireEvent.mouseUp(window)
    await vi.waitFor(() => expect(onCellEdit).toHaveBeenCalledTimes(1))
    expect(jobs).toBe(0)

    dragTo(4)
    fireEvent.mouseUp(window)
    await vi.waitFor(() => expect(onCellEdit).toHaveBeenCalledTimes(4))
    expect(jobs).toBe(1)
  })

  it('failed drag-copy rows are reported once and stay selected', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const onCellEdit = vi.fn(async (row: Row, _key?: string, _value?: string, edit?: { bulk: boolean }) => {
      if (row.id !== '2' && row.id !== '5') return
      // What the pages do: toast a single edit, throw a bulk one.
      if (edit?.bulk) throw new Error('boom')
      toast.error('Could not save change')
    })
    renderMany(onCellEdit, true)
    dragTo(5)
    fireEvent.mouseUp(window)

    await vi.waitFor(() => expect(onCellEdit).toHaveBeenCalledTimes(4))
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('2 of 4 rows were not saved', expect.anything())
    expect(toast.success).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(screen.getByText('2 selected')).toBeTruthy())
    const ticked = screen.getAllByLabelText('Select row').map((box) => (box as HTMLInputElement).checked)
    expect(ticked).toEqual([false, true, false, false, true, false])
  })

  it('a table without selection does not claim failed rows are selected', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    renderMany(vi.fn().mockRejectedValue(new Error('boom')))
    dragTo(2)
    fireEvent.mouseUp(window)

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const { description } = vi.mocked(toast.error).mock.calls[0][1] as { description: string }
    expect(description).not.toContain('selected')
  })

  it('a successful drag-copy leaves an existing selection alone', async () => {
    renderMany(vi.fn(async () => {}), true)
    fireEvent.click(screen.getAllByLabelText('Select row')[5])
    dragTo(2)
    fireEvent.mouseUp(window)

    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
    expect(screen.getByText('1 selected')).toBeTruthy()
  })

  it('closing the table during a drag saves nothing', async () => {
    const onCellEdit = vi.fn(async () => {})
    const { unmount } = renderMany(onCellEdit)
    dragTo(4)
    unmount()
    fireEvent.mouseUp(window)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onCellEdit).not.toHaveBeenCalled()
  })

  it('copying to one row keeps single-edit behaviour', async () => {
    const onCellEdit = vi.fn(async () => {})
    renderMany(onCellEdit)
    dragTo(1)
    fireEvent.mouseUp(window)
    await vi.waitFor(() => expect(onCellEdit).toHaveBeenCalledTimes(1))
    expect(onCellEdit.mock.calls).toEqual([[MANY[1], 'status', 'NEW']])
    expect(toast.success).not.toHaveBeenCalled()
  })
})
