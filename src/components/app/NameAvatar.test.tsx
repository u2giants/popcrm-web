/**
 * @vitest-environment happy-dom
 *
 * Issue #140: a name of only spaces used to draw an empty circle.
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { NameAvatar } from './NameAvatar'

afterEach(cleanup)

it.each([
  [null, '?'],
  ['', '?'],
  ['   ', '?'],
  ['Holly', 'HO'],
  ['  Holly  ', 'HO'],
  ['Holly Anne Price', 'HP'],
])('shows initials for %j', (name, expected) => {
  const { container } = render(<NameAvatar name={name} />)
  expect(container.textContent).toBe(expected)
})
