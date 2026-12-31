import type { Json } from './database.types'

export function jsonObject(value: Json | undefined): Record<string, Json | undefined> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function jsonString(value: Json | undefined): string | null {
  return typeof value === 'string' ? value : null
}
