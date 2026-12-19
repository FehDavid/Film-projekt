import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, IncomingMessage, request, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Socket } from 'node:net'
import { test, type TestContext } from 'node:test'
import { Server } from 'socket.io'
import { createRoomRateLimits } from '../src/room-rate-limits.js'

async function startServer(t: TestContext, options?: Parameters<typeof createRoomRateLimits>[0], withSockets = false) {
  const limits = createRoomRateLimits(options)
  const server = createServer((req, res) => limits.http(req, res, () => {
    res.writeHead(204).end()
  }))
  const io = withSockets ? new Server(server) : undefined
  io?.engine.use(limits.socket)
  io?.engine.on('connection', limits.trackSocket)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    if (io) await io.close()
    else await new Promise<void>(resolve => server.close(() => resolve()))
  })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

function httpStatus(limits: ReturnType<typeof createRoomRateLimits>, method: string, path: string, source = '192.0.2.1') {
  const socket = new Socket()
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' })
  const req = new IncomingMessage(socket)
  req.method = method
  req.url = path
  req.headers['x-forwarded-for'] = source
  const response = new ServerResponse(req)
  let reachedHandler = false
  limits.http(req, response, () => { reachedHandler = true })
  return reachedHandler ? 204 : response.statusCode
}

test('rejects surplus room creation before reaching the handler and resets the window', async t => {
  let now = 0
  const base = await startServer(t, { now: () => now })
  for (let index = 0; index < 30; index++) {
    const reply = await fetch(`${base}/api/rooms`, { method: 'POST',
      headers: { 'X-Forwarded-For': `192.0.2.${index + 1}` } })
    assert.equal(reply.status, 204)
  }

  const rejected = await fetch(`${base}/API/ROOMS/?retry=1`, { method: 'POST' })
  assert.equal(rejected.status, 429)
  assert.equal(rejected.headers.get('retry-after'), '60')
  assert.deepEqual(await rejected.json(), { code: 'RATE_LIMITED' })
  assert.equal((await fetch(`${base}/api/rooms`)).status, 204)

  now += 60_000
  assert.equal((await fetch(`${base}/api/rooms`, { method: 'POST' })).status, 204)
})

test('short code attempts share a separate 20 per minute budget per source', () => {
  let now = 0
  const limits = createRoomRateLimits({ proxy: 'loopback', now: () => now })
  const path = '/api/rooms/join-by-code'
  for (let i = 0; i < 20; i++) assert.equal(httpStatus(limits, 'POST', path), 204)
  assert.equal(httpStatus(limits, 'POST', path.toUpperCase() + '/?retry=1'), 429)
  assert.equal(httpStatus(limits, 'POST', path, '192.0.2.2'), 204)
  assert.equal(httpStatus(limits, 'POST', '/api/rooms/room-a/join'), 204)
  now += 60_000
  assert.equal(httpStatus(limits, 'POST', path), 204)
})

test('joins from a shared network have a separate early allowance for each invite', () => {
  const limits = createRoomRateLimits({ proxy: 'loopback' })
  for (let index = 0; index < 24; index++) {
    assert.equal(httpStatus(limits, 'POST', '/api/rooms/room-a/join'), 204)
  }
  assert.equal(httpStatus(limits, 'POST', '/api/rooms/room-%61/join'), 429)
  assert.equal(httpStatus(limits, 'POST', '/api/rooms/room-a/join', '192.0.2.2'), 204)
  assert.equal(httpStatus(limits, 'POST', '/api/rooms/room-b/join'), 204)
})

test('room admission has a shared window independent of the early join allowance', () => {
  let now = 0
  const limits = createRoomRateLimits({ now: () => now })
  for (let index = 0; index < 30; index++) limits.admitRoomJoin('room-a')
  assert.throws(() => limits.admitRoomJoin('room-a'), { code: 'RATE_LIMITED', retryAfter: 60 })
  limits.admitRoomJoin('room-b')
  now += 60_000
  limits.admitRoomJoin('room-a')
})

test('individual solo intake and global room creation have independent allowances', () => {
  let now = 0
  const limits = createRoomRateLimits({ proxy: 'loopback', now: () => now })
  for (let index = 0; index < 12; index++) {
    assert.equal(httpStatus(limits, 'POST', '/api/movies/solo-rounds'), 204)
  }
  assert.equal(httpStatus(limits, 'POST', '/api/movies/solo-rounds'), 429)
  assert.equal(httpStatus(limits, 'POST', '/api/movies/solo-rounds', '192.0.2.2'), 204)
  for (let index = 0; index < 60; index++) limits.admitRoomCreation()
  assert.throws(() => limits.admitRoomCreation(), { code: 'RATE_LIMITED', retryAfter: 60 })
  now += 60_000
  limits.admitRoomCreation()
})

test('solo intake limits total validated requests per minute', async () => {
  let now = 0
  const limits = createRoomRateLimits({ now: () => now })
  for (let index = 0; index < 60; index++) assert.equal(await limits.runSolo(async () => true), true)
  await assert.rejects(limits.runSolo(async () => true), { code: 'RATE_LIMITED', retryAfter: 60 })
  now += 60_000
  assert.equal(await limits.runSolo(async () => true), true)
})

test('solo selection concurrency slots are held until their work settles', async () => {
  const limits = createRoomRateLimits({ now: () => 0 })
  for (let index = 0; index < 55; index++) await limits.runSolo(async () => true)
  const tasks = Array.from({ length: 4 }, () => Promise.withResolvers<void>())
  const work = tasks.map(task => limits.runSolo(() => task.promise))
  await assert.rejects(limits.runSolo(async () => true), { code: 'RATE_LIMITED', retryAfter: 1 })
  await assert.rejects(limits.runSolo(async () => true), { code: 'RATE_LIMITED', retryAfter: 1 })
  tasks[0].reject(new Error('The selection failed'))
  await assert.rejects(work[0], /The selection failed/)
  assert.equal(await limits.runSolo(async () => true), true)
  for (const task of tasks.slice(1)) task.resolve()
  await Promise.all(work.slice(1))
})

test('room polling, metadata reads and room changes have independent network allowances', () => {
  const limits = createRoomRateLimits({ proxy: 'loopback' })
  for (let index = 0; index < 600; index++) {
    assert.equal(httpStatus(limits, 'GET', '/api/rooms/room-a'), 204)
    assert.equal(httpStatus(limits, 'GET', '/api/movies/metadata?ids=movie-a'), 204)
  }
  assert.equal(httpStatus(limits, 'HEAD', '/api/rooms/room-a'), 429)
  assert.equal(httpStatus(limits, 'HEAD', '/api/movies/metadata?ids=movie-a'), 429)
  for (let index = 0; index < 300; index++) {
    assert.equal(httpStatus(limits, 'PUT', '/api/rooms/room-a/votes/movie-a'), 204)
  }
  assert.equal(httpStatus(limits, 'POST', '/api/rooms/room-a/presence'), 429)
  assert.equal(httpStatus(limits, 'GET', '/api/rooms/room-a', '192.0.2.2'), 204)
})

test('Render room creation budgets follow the managed edge client address', async t => {
  const base = await startServer(t, { proxy: 'render' })
  const post = (address: string) => fetch(`${base}/api/rooms`, {
    method: 'POST', headers: { 'CF-Connecting-IP': address },
  })
  for (let index = 0; index < 30; index++) assert.equal((await post('192.0.2.1')).status, 204)
  const rejected = await post('192.0.2.1')
  assert.equal(rejected.status, 429)
  await rejected.text()
  assert.equal((await post('2001:db8::1')).status, 204)
})

test('bounds new socket connections without restricting existing polling or upgrades', { timeout: 10_000 }, async t => {
  const base = await startServer(t, undefined, true)
  const path = `${base}/socket.io/?EIO=4&transport=polling`
  const sessions = await Promise.all(Array.from({ length: 32 }, async () => {
    const response = await fetch(path)
    assert.equal(response.status, 200)
    const packet = await response.text()
    return JSON.parse(packet.slice(1)).sid as string
  }))
  const denied = await fetch(path)
  assert.equal(denied.status, 429)
  assert(denied.headers.has('retry-after'))
  await denied.text()
  const duplicateSid = await fetch(`${path}&sid=${sessions[0]}&sid=`)
  assert.equal(duplicateSid.status, 429)
  await duplicateSid.text()

  const wsStatus = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(`${base}/socket.io/?EIO=4&transport=websocket`, {
      headers: { Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' },
    }, res => { res.resume(); resolve(res.statusCode) })
    req.once('error', reject)
    req.once('upgrade', (_res, socket) => {
      socket.destroy()
      reject(new Error('The new websocket was not rate limited'))
    })
    req.end()
  })
  assert.equal(wsStatus, 429)

  const upgraded = new WebSocket(`${base.replace('http:', 'ws:')}/socket.io/?EIO=4&transport=websocket&sid=${sessions[0]}`)
  await once(upgraded, 'open')
  const probing = once(upgraded, 'message')
  upgraded.send('2probe')
  const [probe] = await probing
  assert.equal(probe.data, '3probe')
  const connected = once(upgraded, 'message')
  upgraded.send('5')
  upgraded.send('40')
  const [socketPacket] = await connected
  assert.match(socketPacket.data, /^40/)

  const existing = await fetch(`${path}&sid=${sessions[1]}`, { method: 'POST', body: '1' })
  assert.equal(existing.status, 200)
  await existing.text()
  const replacement = await fetch(path)
  assert.equal(replacement.status, 200)
  await replacement.text()
  upgraded.close()
})
