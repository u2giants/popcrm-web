export interface ErrorReport {
  area: string
  name: string
  code?: string
  message: string
  path: string
  commit: string | null
}

export const WITHHELD_MESSAGE: string
export function redact(text: string): string
export function cleanReport(report: { [Field in keyof ErrorReport]?: unknown }): ErrorReport
