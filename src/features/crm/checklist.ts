/** One entry per non-empty line, without its leading bullet or dash. */
export function parseChecklist(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\-*•‣◦]+/, '').trim())
    .filter(Boolean)
}
