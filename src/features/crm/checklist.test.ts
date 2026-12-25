import { expect, it } from 'vitest'
import { parseChecklist } from './checklist'

it('reads one action per line, without bullets or empty lines', () => {
  expect(parseChecklist('- Send samples\r\n\r\n  • Book a call\n* Re-check price')).toEqual([
    'Send samples',
    'Book a call',
    'Re-check price',
  ])
})
