import { describe, expect, it } from 'vitest'
import { isEmailAddress } from './emailAddress'

describe('isEmailAddress', () => {
  it('accepts an ordinary address', () => {
    expect(isEmailAddress('dana.reed+orders@mail.harbor.example')).toBe(true)
  })

  it.each([
    '',
    'dana',
    'dana.harbor.example',
    'dana@',
    '@harbor.example',
    'dana@harbor',
    'dana reed@harbor.example',
    'dana@harbor.example ',
    'dana@reed@harbor.example',
  ])('rejects text that is not an email address: "%s"', (text) => {
    expect(isEmailAddress(text)).toBe(false)
  })
})
