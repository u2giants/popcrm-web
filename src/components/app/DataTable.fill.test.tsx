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
import { itemAt } from '@/test/itemAt'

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
const fillHandle = () => itemAt(screen.getAllByRole('button', { name: 'Drag to copy down' }), 0)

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
    const { description } = itemAt(vi.mocked(toast.error).mock.calls, 0)[1] as { description: string }
    expect(description).not.toContain('selected')
  })

  it('a successful drag-copy leaves an existing selection alone', async () => {
    renderMany(vi.fn(async () => {}), true)
    fireEvent.click(itemAt(screen.getAllByLabelText('Select row'), 5))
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

// Issue #128: a copied value must be one staff could have picked on that row.
describe('DataTable drag-copy only writes choices the row offers', () => {
  type Mail = { id: string; customer: 'a' | 'b'; program: string; tag: string; status: string }
  const mail = (id: string, customer: 'a' | 'b', program = ''): Mail => ({ id, customer, program, tag: '', status: 'NEW' })

  // Like Email Routing: each row offers only its own customer's programs.
  const programsOf = (m: Mail) => [
    { value: '', label: 'Unassigned' },
    { value: `${m.customer}1`, label: `Program ${m.customer}1` },
    { value: `${m.customer}2`, label: `Program ${m.customer}2` },
  ]
  const PROGRAM: Column<Mail> = {
    key: 'program', header: 'Program', editValue: (m) => m.program, editOptions: programsOf, cell: (m) => m.program,
  }

  function renderMail(rows: Mail[], column: Column<Mail> = PROGRAM) {
    const onCellEdit = vi.fn<(row: Mail, key: string, value: string) => Promise<void>>(async () => {})
    render(<DataTable rows={rows} columns={[column]} getRowId={(m) => m.id} onCellEdit={onCellEdit} />)
    return onCellEdit
  }

  async function dragFirstRowTo(index: number) {
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(rowTd(index))
    fireEvent.mouseDown(fillHandle())
    fireEvent.mouseMove(window, { clientX: 20, clientY: 20 })
    fireEvent.mouseUp(window)
    // Let every save and the message after it finish.
    await new Promise((resolve) => setTimeout(resolve, 0))
  }

  const writes = (onCellEdit: ReturnType<typeof renderMail>) =>
    onCellEdit.mock.calls.map(([row, , value]) => [row.id, value])

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('skips a row that does not offer the value', async () => {
    const onCellEdit = renderMail([mail('1', 'a', 'a1'), mail('2', 'b', 'b1')])
    await dragFirstRowTo(1)
    expect(writes(onCellEdit)).toEqual([])
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.info).toHaveBeenCalledWith('1 row skipped: that choice is not available for it.')
  })

  it('still fills a row that offers the value', async () => {
    const onCellEdit = renderMail([mail('1', 'a', 'a1'), mail('2', 'a', 'a2'), mail('3', 'b'), mail('4', 'a')])
    await dragFirstRowTo(3)
    expect(writes(onCellEdit)).toEqual([['2', 'a1'], ['4', 'a1']])
    expect(toast.success).toHaveBeenCalledWith('Set 2 rows to Program a1')
  })

  it('can clear rows that offer an empty choice', async () => {
    const onCellEdit = renderMail([mail('1', 'a'), mail('2', 'a', 'a1'), mail('3', 'b', 'b1')])
    await dragFirstRowTo(2)
    expect(writes(onCellEdit)).toEqual([['2', ''], ['3', '']])
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('does not clear a row that offers no empty choice', async () => {
    const rows = [{ ...mail('1', 'a'), status: '' }, mail('2', 'a')]
    const onCellEdit = renderMail(rows, {
      key: 'status', header: 'Status', editValue: (m) => m.status, cell: (m) => m.status,
      editOptions: [{ value: 'NEW', label: 'New' }],
    })
    await dragFirstRowTo(1)
    expect(writes(onCellEdit)).toEqual([])
    expect(toast.info).toHaveBeenCalledTimes(1)
  })

  it('still copies a typed value', async () => {
    const rows = [{ ...mail('1', 'a'), tag: 'Typed' }, mail('2', 'b')]
    const onCellEdit = renderMail(rows, {
      key: 'tag', header: 'Tag', editValue: (m) => m.tag, cell: (m) => m.tag,
      editOptions: [{ value: '', label: 'None' }], allowCustomEditValue: true,
    })
    await dragFirstRowTo(1)
    expect(writes(onCellEdit)).toEqual([['2', 'Typed']])
  })

  it('keyboard copy obeys the same rule', () => {
    const onCellEdit = renderMail([mail('1', 'a', 'a1'), mail('2', 'a'), mail('3', 'b')])
    const handles = screen.getAllByRole('button', { name: 'Drag to copy down' })
    fireEvent.keyDown(itemAt(handles, 0), { key: 'Enter' })
    expect(writes(onCellEdit)).toEqual([['2', 'a1']])
    expect(toast.info).not.toHaveBeenCalled()
    cleanup()

    const blocked = renderMail([mail('1', 'a', 'a1'), mail('2', 'b')])
    fireEvent.keyDown(fillHandle(), { key: 'Enter' })
    expect(writes(blocked)).toEqual([])
    expect(toast.info).toHaveBeenCalledWith('1 row skipped: that choice is not available for it.')
  })

  it('reports skipped rows once', async () => {
    const onCellEdit = renderMail([
      mail('1', 'a', 'a1'), mail('2', 'b'), mail('3', 'a'), mail('4', 'b', 'b1'), mail('5', 'a', 'a2'), mail('6', 'b'),
    ])
    await dragFirstRowTo(5)
    expect(writes(onCellEdit)).toEqual([['3', 'a1'], ['5', 'a1']])
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledTimes(1)
    expect(toast.info).toHaveBeenCalledWith('3 rows skipped: that choice is not available for them.')
  })
})
