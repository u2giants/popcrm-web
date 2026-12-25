import { useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from './auth'

/**
 * Drops everything loaded for one person before anything is shown to the next
 * (issue #139). The screens come down first: a mounted list keeps showing its
 * rows even after the store behind it is cleared.
 */
export function PersonData({ children }: { children: ReactNode }) {
  const { signInId } = useAuth()
  const queryClient = useQueryClient()
  // The person the stored data belongs to. Null while nothing is stored.
  const [owner, setOwner] = useState<string | null>(null)
  if (owner === null && signInId !== null) setOwner(signInId)
  const changing = owner !== null && owner !== signInId

  useEffect(() => {
    if (!changing) return
    let current = true
    // Cancel first, so a late answer cannot refill the store.
    void queryClient.cancelQueries().then(() => {
      if (!current) return
      queryClient.clear()
      setOwner(signInId)
    })
    return () => {
      current = false
    }
  }, [changing, queryClient, signInId])

  return changing ? null : children
}
