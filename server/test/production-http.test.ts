import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { Controller, Get, Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { io } from 'socket.io-client'
import { ErrorMonitor } from '../src/error-monitor.js'
import { configureProductionHttp } from '../src/production-http.js'
import { RoomEvents } from '../src/room-events.js'
import { createRoomRateLimits } from '../src/room-rate-limits.js'

class TransportController {
  health() { return { ready: true } }
}

Controller()(TransportController)
Get()(TransportController.prototype, 'health', Object.getOwnPropertyDescriptor(TransportController.prototype, 'health')!)
class TransportModule {}
Module({ controllers: [TransportController] })(TransportModule)

test('production hardens HTTP responses and limits API requests to the public origin', async () => {
  const app = await NestFactory.create(TransportModule, { logger: false })
  try {
    const origin = new URL('https://film.example')
    configureProductionHttp(app, origin, true)
    await app.listen(0, '127.0.0.1')
    const url = await app.getUrl()

    const sameOrigin = await fetch(url, { headers: { Origin: origin.origin } })
    assert.equal(sameOrigin.status, 200)
    assert.equal(sameOrigin.headers.get('strict-transport-security'), 'max-age=31536000')
    assert.equal(sameOrigin.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(sameOrigin.headers.get('x-frame-options'), 'DENY')
    assert.equal(sameOrigin.headers.get('x-powered-by'), null)
    await sameOrigin.json()

    const foreignOrigin = await fetch(url, { headers: { Origin: 'https://other.example' } })
    assert.equal(foreignOrigin.status, 403)
    assert.equal(foreignOrigin.headers.get('access-control-allow-origin'), null)
    assert.deepEqual(await foreignOrigin.json(), { code: 'AUTH_REQUIRED' })

    const direct = await fetch(url)
    assert.equal(direct.status, 200)
    await direct.json()
  } finally {
    await app.close()
  }
})

test('production requires an HTTPS origin and development allows HTTP LAN addresses', async () => {
  const app = await NestFactory.create(TransportModule, { logger: false })
  try {
    for (const url of ['http://film.example', 'https://film.example/path', 'https://name:password@film.example']) {
      assert.throws(() => configureProductionHttp(app, new URL(url), true), /PUBLIC_ORIGIN/)
    }
    configureProductionHttp(app, new URL('http://192.168.1.25:5173'), false)
    await app.listen(0, '127.0.0.1')
    const response = await fetch(await app.getUrl())
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('strict-transport-security'), null)
    await response.json()
  } finally {
    await app.close()
  }
})

test('production only upgrades WebSockets with the configured origin and allows same-origin polling', async () => {
  const server = createServer()
  const events = new RoomEvents()
  const publicOrigin = 'https://film.example'
  events.attach(server, publicOrigin, { authenticate: async () => {} }, createRoomRateLimits(), true, new ErrorMonitor())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  const auth = { code: 'origin-test', token: 'a'.repeat(64) }
  try {
    for (const [transport, origin, allowed] of [
      ['websocket', publicOrigin, true], ['websocket', 'https://other.example', false],
      ['websocket', undefined, false], ['polling', undefined, true], ['polling', 'https://other.example', false],
    ] as const) {
      const socket = io(url, { auth, transports: [transport], reconnection: false, timeout: 1000, autoConnect: false,
        extraHeaders: origin ? { Origin: origin } : {} })
      try {
        assert.equal(await new Promise<boolean>(resolve => {
          socket.once('connect', () => resolve(true))
          socket.once('connect_error', () => resolve(false))
          socket.connect()
        }), allowed)
      } finally {
        socket.disconnect()
      }
    }
  } finally {
    events.beforeApplicationShutdown()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})
