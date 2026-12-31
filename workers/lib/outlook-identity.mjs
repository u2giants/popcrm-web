// How the Outlook import recognises a message it already stored (#143).
//
// Outlook gives a message a new id when it changes folder, so the id alone
// makes a moved message look new. Its permanent internet message id does not
// change. Two messages are the same only when mailbox and permanent id are both
// equal: separate messages can share sender, subject, preview and second.

const UNIQUE_VIOLATION = '23505'

function rows(result) {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

// The two identity columns for a message. An empty permanent id is stored as
// null, because two unknown ids must never look equal.
export function outlookIdentity(message, mailbox) {
  return {
    internet_message_id: String(message.internetMessageId ?? '').trim() || null,
    source_mailbox: String(mailbox ?? '').trim().toLowerCase() || null,
  }
}

// Gives a record from before #143 its permanent id, so the message is still
// recognised after its next move. When another record already holds the pair,
// that one follows the message and this older copy stays as it is.
async function fillIdentity(emails, id, identity) {
  const { error } = await emails().update(identity).eq('id', id).is('internet_message_id', null)
  if (error && error.code !== UNIQUE_VIOLATION) throw new Error(error.message)
}

// True when the message is already stored. A message that came back under a new
// Outlook id keeps its one record, which takes the new id; its customer, program
// and everything else a person chose stay. `emails` returns a fresh query on
// crm.email_message. Both lookups use a unique index; outlook_message_id has
// none, so it is written but never searched (#122).
export async function isStoredOutlookMessage(emails, message, mailbox) {
  const known = rows(await emails().select('id,internet_message_id').eq('external_source', 'outlook').eq('external_id', message.id).limit(1))
  const identity = outlookIdentity(message, mailbox)
  const complete = Boolean(identity.internet_message_id && identity.source_mailbox)
  if (known.length) {
    if (complete && !known[0].internet_message_id) await fillIdentity(emails, known[0].id, identity)
    return true
  }
  if (!complete) return false
  const moved = rows(await emails().select('id')
    .eq('source_mailbox', identity.source_mailbox)
    .eq('internet_message_id', identity.internet_message_id)
    .limit(1))
  if (!moved.length) return false
  rows(await emails().update({ external_id: message.id, outlook_message_id: message.id }).eq('id', moved[0].id))
  return true
}
