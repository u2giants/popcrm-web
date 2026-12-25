import { expect, it } from 'vitest'

it('issue 137 deliberately failing test', () => {
  expect('broken').toBe('working')
})
