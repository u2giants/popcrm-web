import { describe, expect, it } from 'vitest'
import { MAX_ROUTING_TEXT, htmlToText, messageText } from './lib/message-text.mjs'
import { extractAddresses } from './lib/worker-foundation.mjs'

describe('message text', () => {
  it('keeps what a reader sees', () => {
    expect(htmlToText('<p>Hi <b>Ann</b>,</p><p>PO-<span>123456</span> &amp; more</p>').replace(/\s+/g, ' ').trim())
      .toBe('Hi Ann, PO-123456 & more')
    expect(extractAddresses(htmlToText('From: Ann &lt;ann@a.example&gt;<br>To: bob@b.example')))
      .toEqual(['ann@a.example', 'bob@b.example'])
  })

  it('separates words that only tags kept apart', () => {
    expect(htmlToText('<td>ann@a.example</td><td>bob</td>')).toMatch(/^\s*ann@a\.example\s+bob\s*$/)
  })

  it.each([
    ['an attribute', '<a href="mailto:x@b.example" title="PO-123456 > x@b.example">here</a>'],
    ['a comment', '<!-- x@b.example PO-123456 -->here'],
    ['an unclosed comment', 'here<!-- x@b.example'],
    ['an unclosed tag', 'here<a title="x@b.example'],
    ['a style block', '<style>x@b.example</style>here'],
    ['a script block', '<SCRIPT>"x@b.example"</SCRIPT>here'],
    ['the head', '<head><title>x@b.example</title></head>here'],
  ])('drops %s', (_name, html) => {
    expect(htmlToText(html).trim()).toBe('here')
  })

  it('does not read decoded text as markup again', () => {
    expect(htmlToText('&amp;lt;b&amp;gt;')).toBe('&lt;b&gt;')
  })

  it('keeps a bare "less than" and an unknown entity', () => {
    expect(htmlToText('5 < 6 &foo; 3<4')).toBe('5 < 6 &foo; 3<4')
  })

  it.each([
    ['open brackets', '<'], ['open tags', '<a '], ['quotes', '<a ="'], ['comments', '<!--'], ['styles', '<style>'], ['ampersands', '&#'],
  ])('stays quick on 5 MB of %s', (_name, piece) => {
    const started = performance.now()
    const text = htmlToText(piece.repeat(Math.ceil(5_000_000 / piece.length)))
    expect(text.length).toBeLessThanOrEqual(MAX_ROUTING_TEXT)
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('reads plain text as it is, and the preview when there is no body', () => {
    expect(messageText({ body: { contentType: 'text', content: 'Ann <ann@a.example>' } })).toBe('Ann <ann@a.example>')
    expect(messageText({ body: { contentType: 'html', content: '<i>Hi</i>' } })).toBe('Hi')
    expect(messageText({ bodyPreview: 'Short' })).toBe('Short')
    expect(messageText({})).toBe('')
  })
})
