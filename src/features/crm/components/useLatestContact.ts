import { useMemo, useState } from 'react'
import type { CrmContact } from '@/features/crm/contact'
import { idOf } from '@/features/crm/format'

type ContactValues = Partial<CrmContact>

interface SavedEdits {
  id: string
  /** What was saved here, as full records. */
  values: ContactValues
  /** What the opened row held for those fields when they were saved. */
  replaced: ContactValues
}

const stillHolds = (row: CrmContact, replaced: ContactValues, field: keyof CrmContact) =>
  idOf(row[field]) === idOf(replaced[field])

/**
 * The contact the panel shows: the row it was opened with, plus every edit
 * confirmed since. The row can stay old after a save, so a saved value is shown
 * until the row changes that field itself. Opening another contact drops them.
 */
export function useLatestContact(row: CrmContact | null) {
  const [saved, setSaved] = useState<SavedEdits | null>(null)
  if (saved && row && saved.id !== row.id) setSaved(null)

  const contact = useMemo(() => {
    if (!row || saved?.id !== row.id) return row
    const fields = (Object.keys(saved.values) as (keyof CrmContact)[]).filter((f) => stillHolds(row, saved.replaced, f))
    return { ...row, ...Object.fromEntries(fields.map((f) => [f, saved.values[f]])) }
  }, [row, saved])

  /** Call only after the server confirmed the save. */
  function applySaved(values: ContactValues) {
    if (!row) return
    const replaced = Object.fromEntries((Object.keys(values) as (keyof CrmContact)[]).map((f) => [f, row[f]]))
    setSaved((before) => {
      const earlier = before?.id === row.id ? before : null
      return {
        id: row.id,
        values: { ...earlier?.values, ...values },
        replaced: { ...earlier?.replaced, ...replaced },
      }
    })
  }

  return [contact, applySaved] as const
}
