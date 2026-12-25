import { expect, it } from 'vitest'
import { itemAt } from './itemAt'

it('returns the item, and fails the test when it is missing', () => {
  expect(itemAt(['a', 'b'], 1)).toBe('b')
  expect(() => itemAt(['a'], 1)).toThrow('Expected an item at index 1, but the list has 1.')
})
