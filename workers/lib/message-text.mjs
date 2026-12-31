// Turns a stored message body into the plain text that routing reads.
//
// One pass from left to right, with no backtracking, so the time grows with the
// size of the message and never faster. Stops once it has MAX_ROUTING_TEXT.

export const MAX_ROUTING_TEXT = 64 * 1024

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
// Elements whose content a reader never sees.
const UNSEEN = new Set(['script', 'style', 'head', 'title', 'template', 'noscript'])
// Elements inside a line of text; every other tag separates words.
const INLINE = new Set(['a', 'b', 'i', 'u', 's', 'em', 'strong', 'span', 'font', 'small', 'sub', 'sup', 'wbr'])

function decodeEntities(text) {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi, (whole, decimal, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' '
  })
}

// The end of the tag that starts at `from`, skipping any > inside quotes.
function tagEnd(html, from) {
  let quote = ''
  for (let i = from + 1; i < html.length; i += 1) {
    const ch = html[i]
    if (quote) { if (ch === quote) quote = '' } else if (ch === '>') return i
    else if ((ch === '"' || ch === "'") && html[i - 1] === '=') quote = ch
  }
  return -1
}

export function htmlToText(html) {
  const source = String(html ?? '')
  const lower = source.toLowerCase()
  const parts = []
  let length = 0
  let at = 0
  while (at < source.length && length < MAX_ROUTING_TEXT) {
    const open = source.indexOf('<', at)
    const text = source.slice(at, open < 0 ? undefined : open).slice(0, MAX_ROUTING_TEXT - length)
    parts.push(text)
    length += text.length
    if (open < 0) break
    if (source.startsWith('<!--', open)) {
      const close = source.indexOf('-->', open + 4)
      if (close < 0) break
      at = close + 3
      continue
    }
    const name = /^<\/?([a-z][a-z0-9]*)/.exec(lower.slice(open, open + 32))?.[1]
    if (!name && !/^<[!?/]/.test(source.slice(open, open + 2))) {
      parts.push('<') // a bare "less than", not a tag
      length += 1
      at = open + 1
      continue
    }
    const end = tagEnd(source, open)
    if (end < 0) break
    at = end + 1
    if (!INLINE.has(name)) { parts.push(' '); length += 1 }
    if (UNSEEN.has(name) && source[open + 1] !== '/') {
      const close = lower.indexOf(`</${name}`, at)
      if (close < 0) break
      at = close
    }
  }
  return decodeEntities(parts.join('')).slice(0, MAX_ROUTING_TEXT)
}

/** The text of a Microsoft Graph message. Graph marks plain text; anything else is read as HTML. */
export function messageText(message) {
  const { content, contentType } = message.body ?? {}
  if (!content) return plainText(message.bodyPreview)
  return String(contentType).toLowerCase() === 'text' ? plainText(content) : htmlToText(content)
}

export function plainText(text) {
  return String(text ?? '').slice(0, MAX_ROUTING_TEXT)
}
