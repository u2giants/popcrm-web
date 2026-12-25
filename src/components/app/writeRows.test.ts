import { describe, expect, it, vi } from 'vitest'
import { writeRows } from './writeRows'

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('writeRows', () => {
  it('keeps going after a failure and never exceeds the limit', async () => {
    const targets = Array.from({ length: 10 }, (_, i) => i)
    let active = 0
    let peak = 0
    const onProgress = vi.fn()
    const result = await writeRows(
      targets,
      async (n) => {
        active++
        peak = Math.max(peak, active)
        await tick()
        active--
        if (n === 2 || n === 7) throw new Error(`row ${n}`)
      },
      { concurrency: 3, onProgress },
    )

    expect(peak).toBe(3)
    expect(result.saved).toHaveLength(8)
    expect(result.failed).toEqual([2, 7])
    expect((result.firstError as Error).message).toBe('row 2')
    expect(onProgress).toHaveBeenCalledTimes(10)
    expect(onProgress).toHaveBeenLastCalledWith(10, 10)
  })

  it('counts a write that throws before returning a promise as failed', async () => {
    const result = await writeRows(
      ['a', 'b'],
      (row) => {
        if (row === 'a') throw new Error('sync')
      },
      { concurrency: 6 },
    )
    expect(result.failed).toEqual(['a'])
    expect(result.saved).toEqual(['b'])
  })

  it('does nothing for an empty list', async () => {
    const write = vi.fn()
    expect(await writeRows([], write, { concurrency: 6 })).toEqual({ saved: [], failed: [], firstError: null })
    expect(write).not.toHaveBeenCalled()
  })
})
