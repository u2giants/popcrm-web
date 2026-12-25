/// <reference types="node" />
/**
 * @vitest-environment happy-dom
 *
 * #145: tests never contact a live system. Setup: src/test/noNetwork.ts.
 */
import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { takeNetworkAttempts } from './noNetwork'

describe('a test cannot reach the network', () => {
  it('refuses fetch and names the address without its query', async () => {
    await expect(fetch('https://live.example/data?key=hidden')).rejects.toThrow(
      'Refused: https://live.example/data.',
    )
    expect(takeNetworkAttempts()).toEqual(['https://live.example/data'])
  })

  it('refuses any other connection', async () => {
    const error = await new Promise<Error>((resolve) => connect(443, 'live.example').once('error', resolve))
    expect(error.message).toContain('Refused: live.example')
    expect(takeNetworkAttempts()).toEqual(['live.example'])
  })

  it('does not load the address of a frame', async () => {
    const frame = document.createElement('iframe')
    frame.src = 'https://live.example/embedded'
    document.body.append(frame)
    await new Promise((resolve) => setTimeout(resolve, 50))
    frame.remove()
    expect(takeNetworkAttempts()).toEqual([])
  })

  it('still reaches a server on this computer', async () => {
    const server = createServer((_request, response) => response.end('ok'))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    try {
      await new Promise<void>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () => resolve(void socket.destroy())).once('error', reject)
      })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
