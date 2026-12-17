import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Controller, Get, Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { Pool } from 'pg'
import { io } from 'socket.io-client'
import { createApp } from '../src/app.js'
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

test('Render serves the built frontend and the API on one hardened origin', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'film-render-'))
  let readinessQueries = 0
  const pool = { query: async () => {
    readinessQueries++
    throw new Error('Private database details')
  } } as unknown as Pool
  const origin = 'https://film-test.onrender.com'
  try {
    await mkdir(join(dist, 'assets'))
    await Promise.all([
      writeFile(join(dist, 'index.html'), '<head><title>Filmest</title>' +
        '<meta property="og:image" content="http://localhost:5173/banner.jpg" />' +
        '<meta name="twitter:image" content="http://localhost:5173/banner.jpg" /></head>'),
      writeFile(join(dist, 'assets', 'index-A1234567.js'), 'void 0'),
    ])
    const app = await createApp({ pool, publicOrigin: origin, roomSessionSecret: 'a'.repeat(64), production: true, renderDist: dist })
    try {
      await app.listen(0, '127.0.0.1')
      const base = await app.getUrl()
      const page = await fetch(`${base}/?room=test`)
      assert.equal(page.status, 200)
      const html = await page.text()
      assert.match(html, /<title>Filmest<\/title>/)
      assert(html.includes(`property="og:url" content="${origin}/?room=test"`))
      assert(html.includes(`property="og:image" content="${origin}/banner.jpg"`))
      assert(html.includes(`name="twitter:image" content="${origin}/banner.jpg"`))
      const home = await (await fetch(`${base}/?room=%22bad&tracking=ignored`)).text()
      assert(home.includes(`property="og:url" content="${origin}/"`))
      assert.doesNotMatch(home, /localhost|bad|tracking/)
      assert.equal(page.headers.get('cache-control'), 'no-cache')
      const policy = page.headers.get('content-security-policy') ?? ''
      assert.match(policy, /img-src[^;]+image\.reeldb\.io[^;]+image\.tmdb\.org/)
      assert.match(policy, /connect-src[^;]+wss:\/\/film-test\.onrender\.com/)

      const asset = await fetch(`${base}/assets/index-A1234567.js`)
      assert.match(asset.headers.get('cache-control') ?? '', /max-age=31536000, immutable/)
      assert.equal(await asset.text(), 'void 0')
      assert.deepEqual(await (await fetch(`${base}/healthz`)).json(), { status: 'ok' })
      const readiness = await Promise.all(Array.from({ length: 3 }, () => fetch(`${base}/readyz`)))
      for (const reply of readiness) {
        assert.equal(reply.status, 503)
        assert.equal(reply.headers.get('cache-control'), 'no-store')
        assert.deepEqual(await reply.json(), { status: 'unavailable' })
      }
      assert.equal(readinessQueries, 1)
      const rejected = await fetch(`${base}/api/movies/metadata?ids=%21`)
      assert.equal(rejected.status, 400)
      assert.deepEqual(await rejected.json(), { code: 'INVALID_INPUT' })
    } finally {
      await app.close()
    }
  } finally {
    await rm(dist, { recursive: true, force: true })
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
