// Finds sales-order and PO numbers in message text: the built-in patterns, plus
// the patterns a customer may carry in core.customer.so_patterns.
//
// Customer patterns run under limits. One that breaks a limit is skipped with a
// warning and the message continues with the rest. The pattern itself is never
// logged: it is typed by staff and may hold a name.
import vm from 'node:vm'
import { log } from './log.mjs'

export const MAX_CUSTOM_PATTERNS = 20
export const MAX_CUSTOM_PATTERN_LENGTH = 200
export const CUSTOM_PATTERN_TIMEOUT_MS = 200
// An Outlook message is searched twice, once to route it and once to store its
// numbers, so this keeps one message within 500 ms.
export const CUSTOM_SEARCH_BUDGET_MS = 250

const DEFAULT_SO_PATTERNS = [
  /\bSO[\s#?-]?(\d{5,12})\b/gi,
  /\bSales\s+Order[\s:#?-]*(\d{5,12})\b/gi,
  /\bOrder(?:\s*[:#])?\s*(\d{6,12})\b/gi,
]
const DEFAULT_PO_PATTERNS = [
  /\bPO[\s#?-]?(\d{5,12})\b/gi,
  /\bPurchase\s+Order[\s:#?-]*(\d{5,12})\b/gi,
  /\b([DS]\d{4})\b/gi,
]

// `vm` is used only for its time limit; it is not a sandbox. The pattern and
// the text go in as data, never as code. Values are checked inside the time
// limit, so the result stays small whatever the pattern matches.
const RUN_PATTERN = new vm.Script(`(() => {
  const safe = /^[A-Z0-9-]{1,32}$/
  const values = new Set()
  let rejected = 0
  const re = new RegExp(pattern, 'gi')
  let match
  while ((match = re.exec(text)) !== null) {
    const value = (match[1] || match[0]).trim().toUpperCase()
    if (safe.test(value)) values.add(value)
    else if (value) rejected += 1
    if (match[0] === '') re.lastIndex += 1
  }
  return JSON.stringify({ values: [...values], rejected })
})()`)

function customPatterns(patternText, customerId) {
  const patterns = []
  for (const [index, line] of String(patternText || '').split('\n').entries()) {
    const source = line.trim()
    if (!source || source.startsWith('#')) continue
    if (patterns.length === MAX_CUSTOM_PATTERNS) {
      log('warn', 'order_pattern_limit', { customerId, patternLine: index + 1, limit: MAX_CUSTOM_PATTERNS })
      break
    }
    if (source.length > MAX_CUSTOM_PATTERN_LENGTH) {
      log('warn', 'order_pattern_too_long', { customerId, patternLine: index + 1, limit: MAX_CUSTOM_PATTERN_LENGTH })
      continue
    }
    patterns.push({ source, patternLine: index + 1 })
  }
  return patterns
}

function customNumbers(text, patternText, customerId) {
  const found = new Set()
  const deadline = performance.now() + CUSTOM_SEARCH_BUDGET_MS
  for (const { source, patternLine } of customPatterns(patternText, customerId)) {
    const remaining = Math.floor(deadline - performance.now())
    if (remaining < 1) {
      log('warn', 'order_pattern_budget_spent', { customerId, patternLine })
      break
    }
    try {
      const { values, rejected } = JSON.parse(RUN_PATTERN.runInNewContext(
        { pattern: source, text },
        { timeout: Math.min(CUSTOM_PATTERN_TIMEOUT_MS, remaining) },
      ))
      for (const value of values) found.add(value)
      if (rejected) log('warn', 'order_pattern_value_rejected', { customerId, patternLine, rejected })
    } catch (error) {
      const event = error?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'order_pattern_timeout' : 'order_pattern_invalid'
      log('warn', event, { customerId, patternLine })
    }
  }
  return found
}

function builtInNumbers(text, patterns) {
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1].toUpperCase()))
}

export function extractOrderNumbers(text, customerPatterns = '', customerId = null) {
  const searched = String(text || '')
  const custom = customNumbers(searched, customerPatterns, customerId)
  return {
    soNumbers: [...new Set([...builtInNumbers(searched, DEFAULT_SO_PATTERNS), ...custom])],
    poNumbers: [...new Set([...builtInNumbers(searched, DEFAULT_PO_PATTERNS), ...custom])],
  }
}
