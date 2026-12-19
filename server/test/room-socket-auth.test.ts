import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test, type TestContext } from 'node:test'
import { io, type Socket } from 'socket.io-client'
import { ErrorMonitor } from '../src/error-monitor.js'
import { RoomEvents } from '../src/room-events.js'
import { RoomError, tokenHash } from '../src/room-input.js'
import { createRoomRateLimits } from '../src/room-rate-limits.js'
import type { Rooms } from '../src/rooms.js'

const auth = { code: 'film-night', token: 'a'.repeat(64) }

async function startRoomEvents(context: TestContext, authenticate: Rooms['authenticate']) {
  const server = createServer()
  const events = new RoomEvents()
  const clients: Socket[] = []
  events.attach(server, 'https://film.example', { authenticate }, createRoomRateLimits(), false,
    new ErrorMonitor({ log: () => {} }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  context.after(async () => {
    for (const socket of clients) socket.disconnect()
    events.beforeApplicationShutdown()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  })
  const address = server.address()
  assert(address && typeof address !== 'string')

  return (transport: 'polling' | 'websocket' = 'websocket') => {
    const socket = io(`http://127.0.0.1:${address.port}`, {
      auth, autoConnect: false, forceNew: true, reconnection: false, transports: [transport],
    })
    clients.push(socket)
    const outcome = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No room socket authorization outcome within 4.5 seconds.')), 4_500)
      socket.once('connect', () => {
        clearTimeout(timer)
        resolve('connected')
      })
      socket.once('connect_error', error => {
        clearTimeout(timer)
        resolve(error.data?.code ?? error.message)
      })
    })
    socket.connect()
    return { socket, outcome, events }
  }
}

test('orders personal and shared room revisions independently', async context => {
  const connect = await startRoomEvents(context, async () => {})
  const { socket, outcome, events } = connect()
  assert.equal(await outcome, 'connected')
  const received: { revision: number }[] = []
  socket.on('room:changed', event => received.push(event))
  events.publish(auth.code, 4, tokenHash(auth.token))
  events.publish(auth.code, 3, tokenHash(auth.token))
  events.publish(auth.code, 3)
  events.publish(auth.code, 3)
  events.publish(auth.code, 5)
  await context.waitFor(() => assert.equal(received.at(-1)?.revision, 5))
  assert.deepEqual(received, [{ revision: 4 }, { revision: 3 }, { revision: 5 }])
})

test('preserves the membership rejection code on both room transports', async context => {
  const connect = await startRoomEvents(context, async () => { throw new RoomError('AUTH_REQUIRED') })
  for (const transport of ['websocket', 'polling'] as const) {
    assert.equal(await connect(transport).outcome, 'AUTH_REQUIRED')
  }
})

test('disconnects a room socket when membership is revoked before its subscription is established', async context => {
  let checks = 0
  const connect = await startRoomEvents(context, async () => {
    if (++checks === 2) throw new RoomError('AUTH_REQUIRED')
  })
  const { socket, outcome } = connect()
  assert.equal(await outcome, 'connected')
  await context.waitFor(() => assert(socket.disconnected), { timeout: 2000 })
  assert.equal(checks, 2)
})

test('holds capacity for slow membership checks after their clients time out', async context => {
  let active = 0
  const joined = Promise.withResolvers<void>()
  const drained = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const connect = await startRoomEvents(context, async () => {
    if (++active === 12) joined.resolve()
    try { await release.promise } finally {
      if (--active === 0) drained.resolve()
    }
  })
  try {
    const pending = Promise.all(Array.from({ length: 12 }, () => connect().outcome))
    await Promise.race([joined.promise, pending])
    assert.deepEqual(await pending, Array(12).fill('SERVICE_UNAVAILABLE'))
    assert.equal(await connect().outcome, 'SERVICE_UNAVAILABLE')
    assert.equal(active, 12)

    release.resolve()
    await drained.promise
    assert.equal(await connect().outcome, 'connected')
  } finally {
    release.resolve()
  }
})
