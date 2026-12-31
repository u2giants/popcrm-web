/// <reference types="node" />
/**
 * Setup for every test file (issue #145): no test may contact a real address.
 *
 * `fetch` is replaced by one that refuses and names the address. A test that
 * supplies its own `fetch` keeps it. Anything else that opens a connection
 * (a WebSocket, node:http, a frame in the simulated browser) is refused at the
 * socket. Code under test often catches the refusal, so each attempt also fails
 * the test that made it. This computer itself stays reachable, because worker
 * tests start a local server.
 */
import { Socket } from 'node:net'
import { afterAll, afterEach } from 'vitest'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const attempts: string[] = []

function refuse(address: string): Error {
  attempts.push(address)
  return new Error(`Tests may not use the network. Refused: ${address}. Fake this call in the test.`)
}

/** Returns the refused addresses and forgets them, so they no longer fail the test. */
export function takeNetworkAttempts(): string[] {
  return attempts.splice(0)
}

const realFetch = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const raw = input instanceof Request ? input.url : String(input)
  const url = new URL(raw, globalThis.location?.href)
  if (/^https?:$/.test(url.protocol) && !LOCAL_HOSTS.has(url.hostname)) {
    throw refuse(url.origin + url.pathname) // no query: it can hold a key
  }
  return realFetch(input, init)
}

/** The host a `Socket.connect` call is for, or null for a local pipe. */
function targetOf(args: unknown[]): string | null {
  // Node's own callers pass one array: [options, callback].
  const connectArgs: unknown[] = Array.isArray(args[0]) ? args[0] : args
  const [first, second] = connectArgs
  if (typeof first === 'object' && first !== null) {
    const options = first as { path?: string | null; host?: string | null }
    return options.path ? null : options.host || 'localhost'
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) return null
  return typeof second === 'string' ? second : 'localhost'
}

const realConnect = Socket.prototype.connect as (...args: unknown[]) => Socket
Socket.prototype.connect = function (this: Socket, ...args: unknown[]) {
  const host = targetOf(args)
  if (host === null || LOCAL_HOSTS.has(host)) return realConnect.apply(this, args)
  return this.destroy(refuse(host))
} as typeof Socket.prototype.connect

function failOnAttempts() {
  const refused = takeNetworkAttempts()
  if (refused.length) {
    throw new Error(`This test tried to use the network: ${[...new Set(refused)].join(', ')}. Fake the call instead.`)
  }
}

afterEach(failOnAttempts)
afterAll(failOnAttempts)
