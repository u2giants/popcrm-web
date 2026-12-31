import { describe, expect, it } from 'vitest'
import { createFakeSupabase } from './fake-supabase.mjs'
import { isStoredOutlookMessage, outlookIdentity } from './outlook-identity.mjs'

const MAILBOX = 'one@popcre.example'
const stored = (over = {}) => ({
  id: 'row-1', external_source: 'outlook', external_id: 'old-id', outlook_message_id: 'old-id',
  source_mailbox: MAILBOX, internet_message_id: '<a@mail.example>', subject: 'Same', routing_method: 'MANUAL', company_id: 'c-1', ...over,
})

function database(...initial) {
  const fake = createFakeSupabase({ tables: { 'crm.email_message': initial } })
  return { emails: () => fake.schema('crm').from('email_message'), rows: () => fake.rows.get('crm.email_message') }
}

describe('Outlook message identity', () => {
  it('does not store a moved message twice', async () => {
    const db = database(stored())
    expect(await isStoredOutlookMessage(db.emails, { id: 'new-id', internetMessageId: '<a@mail.example>' }, MAILBOX)).toBe(true)
    // The one record follows the message and keeps what a person chose.
    expect(db.rows()).toEqual([stored({ external_id: 'new-id', outlook_message_id: 'new-id' })])
  })

  it('still treats a known Outlook id as a duplicate', async () => {
    const older = stored({ source_mailbox: null, internet_message_id: null })
    const db = database(older)
    expect(await isStoredOutlookMessage(db.emails, { id: 'old-id', internetMessageId: '<a@mail.example>' }, MAILBOX)).toBe(true)
    // Its permanent id is filled in, so it is recognised after the next move.
    expect(db.rows()).toEqual([stored()])
    expect(await isStoredOutlookMessage(db.emails, { id: 'new-id', internetMessageId: '<a@mail.example>' }, MAILBOX)).toBe(true)
    expect(db.rows()).toEqual([stored({ external_id: 'new-id', outlook_message_id: 'new-id' })])
  })

  it('leaves an older copy as it is when another record already has the permanent id', async () => {
    const copy = stored({ id: 'row-2', external_id: 'copy-id', source_mailbox: null, internet_message_id: null })
    const db = database(stored(), copy)
    expect(await isStoredOutlookMessage(db.emails, { id: 'copy-id', internetMessageId: '<a@mail.example>' }, MAILBOX)).toBe(true)
    expect(db.rows()).toEqual([stored(), copy])
  })

  it('fails when the permanent id cannot be filled in for another reason', async () => {
    const fake = createFakeSupabase({ tables: { 'crm.email_message': [stored({ internet_message_id: null })] } })
    fake.failNext('crm', 'email_message', 'update failed', { op: 'update' })
    await expect(isStoredOutlookMessage(() => fake.schema('crm').from('email_message'), { id: 'old-id', internetMessageId: '<a@mail.example>' }, MAILBOX))
      .rejects.toThrow('update failed')
  })

  it('stores a message without an internet id', async () => {
    const db = database(stored({ internet_message_id: null }))
    for (const internetMessageId of [undefined, null, '', '  ']) {
      expect(outlookIdentity({ internetMessageId }, MAILBOX)).toEqual({ internet_message_id: null, source_mailbox: MAILBOX })
      expect(await isStoredOutlookMessage(db.emails, { id: 'new-id', internetMessageId }, MAILBOX)).toBe(false)
    }
  })

  it('keeps one record per mailbox', async () => {
    const db = database(stored())
    expect(await isStoredOutlookMessage(db.emails, { id: 'new-id', internetMessageId: '<a@mail.example>' }, 'two@popcre.example')).toBe(false)
    expect(db.rows()).toEqual([stored()])
  })

  it('keeps two different messages sent in the same second', async () => {
    const db = database(stored())
    expect(await isStoredOutlookMessage(db.emails, { id: 'new-id', internetMessageId: '<b@mail.example>', subject: 'Same' }, MAILBOX)).toBe(false)
    expect(db.rows()).toEqual([stored()])
  })

  it('reads the mailbox without regard to case or spaces', async () => {
    const db = database(stored())
    expect(await isStoredOutlookMessage(db.emails, { id: 'new-id', internetMessageId: ' <a@mail.example> ' }, ' One@PopCre.example ')).toBe(true)
  })

  it('fails instead of storing a copy when the lookup fails', async () => {
    const failing = { select: () => failing, eq: () => failing, limit: async () => ({ data: null, error: { message: 'lookup failed' } }) }
    await expect(isStoredOutlookMessage(() => failing, { id: 'new-id' }, MAILBOX)).rejects.toThrow('lookup failed')
  })
})
