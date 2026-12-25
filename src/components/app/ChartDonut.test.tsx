/**
 * @vitest-environment happy-dom
 *
 * Issue #140: each slice keeps its own colour without the deprecated Cell.
 */
import { cloneElement, type ReactElement } from 'react'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChartDonut } from './ChartDonut'

// The simulated browser has no layout, so give the chart its size directly.
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement<{ width: number; height: number }> }) =>
    cloneElement(children, { width: 132, height: 132 }),
}))

afterEach(cleanup)

it('draws every slice in its own colour', async () => {
  const { container } = render(
    <ChartDonut
      data={[
        { key: 'a', name: 'Routed', value: 3, color: '#112233' },
        { key: 'b', name: 'Unrouted', value: 1, color: '#445566' },
      ]}
    />,
  )
  await waitFor(() =>
    expect([...container.querySelectorAll('path.recharts-sector')].map((p) => p.getAttribute('fill')))
      .toEqual(['#112233', '#445566']),
  )
})
