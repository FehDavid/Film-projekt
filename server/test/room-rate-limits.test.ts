import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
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

test('trusted proxy requests share a room budget while keeping individual source budgets', async t => {
  const base = await startServer(t, { trustLoopbackProxy: true })
  for (let index = 0; index < 30; index++) {
    const reply = await fetch(`${base}/api/rooms/room-a/join`, { method: 'POST',
      headers: { 'X-Forwarded-For': `192.0.2.${index + 1}` } })
    assert.equal(reply.status, 204)
  }
  const headers = { 'X-Forwarded-For': '192.0.2.31' }
  assert.equal((await fetch(`${base}/api/rooms/room-%61/join`, { method: 'POST', headers })).status, 429)
  assert.equal((await fetch(`${base}/api/rooms/room-b/join`, { method: 'POST', headers })).status, 204)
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
