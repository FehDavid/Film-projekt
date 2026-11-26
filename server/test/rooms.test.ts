import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { INestApplication } from '@nestjs/common'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { io } from 'socket.io-client'
import type { RoomErrorCode, RoomSnapshot } from '../../shared/rooms.js'

const publicOrigin = 'http://127.0.0.1:5173'
const newToken = () => randomBytes(32).toString('hex')
let cluster: EmbeddedPostgres | undefined
let workingDir: string | undefined
let pool: Pool | undefined
let app: INestApplication | undefined
let baseUrl: string
let migrationEnvironment: NodeJS.ProcessEnv

before(async () => {
  const { createApp } = await import('../src/app.js')
  const port = await availablePort()
  workingDir = await mkdtemp(join(tmpdir(), 'film-postgres-'))
  const adminPassword = newToken()
  const databaseUrl = `postgresql://film_app_runtime:${newToken()}@127.0.0.1:${port}/postgres`
  cluster = new EmbeddedPostgres({
    databaseDir: join(workingDir, 'data'),
    port,
    password: adminPassword,
    persistent: false,
    autoRehydrateSymlinks: true,
    postgresFlags: ['-h', '127.0.0.1'],
    onLog: () => {},
  })
  await cluster.initialise()
  await cluster.start()
  migrationEnvironment = {
    ...process.env,
    MIGRATION_DATABASE_URL: `postgresql://postgres:${adminPassword}@127.0.0.1:${port}/postgres`,
    DATABASE_URL: databaseUrl,
    DATABASE_SSL_CA: '',
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    execFileSync(process.execPath, ['server/scripts/migrate.mjs'], { env: migrationEnvironment })
  }
  pool = new Pool({ connectionString: databaseUrl })
  app = await createApp({ pool, publicOrigin })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

after(async () => {
  await app?.close()
  await pool?.end()
  if (cluster) await cluster.stop()
  if (workingDir) await rmdir(workingDir).catch(() => {})
})

function availablePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('No loopback address found')))
        return
      }
      server.close(error => error ? reject(error) : resolve(address.port))
    })
  })
}

async function request(method: string, path: string, token?: string, body?: object) {
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${baseUrl}/api/rooms${path}`, {
    method, headers, body: body && JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

async function room(method: string, path: string, token?: string, body?: object) {
  const response = await request(method, path, token, body)
  assert(response.status >= 200 && response.status < 300, JSON.stringify(response))
  return response.body as RoomSnapshot
}

async function expectError(code: RoomErrorCode, response: ReturnType<typeof request>) {
  const result = await response
  assert(result.status >= 400 && result.status < 500)
  assert.equal(result.body.code, code)
}

test('creates an invite before the host names themselves and retries return the same room', async () => {
  const token = newToken()
  const [first, repeated] = await Promise.all([room('POST', '', token), room('POST', '', token)])
  assert.equal(first.code, repeated.code)
  assert.equal(first.viewer?.id, repeated.viewer?.id)
  assert.equal(first.viewer?.role, 'host')
  assert.equal(first.viewer.nickname, null)
  assert.equal(first.stage, 'lobby')
  assert.deepEqual(first.participants, [])
  assert.equal(first.inviteUrl, `${publicOrigin}/?room=${first.code}`)
  assert.equal((await room('GET', `/${first.code}`)).viewer, null)
  await expectError('ROOM_NOT_FOUND', request('GET', '/unknown-test-room-code'))
  await expectError('AUTH_REQUIRED', request('GET', `/${first.code}`, newToken()))
})

test('limits concurrent joins to nine guests and makes joining idempotent', async () => {
  const host = newToken()
  const created = await room('POST', '', host)
  const path = `/${created.code}`
  const guest = newToken()
  const [first, repeated] = await Promise.all([
    room('POST', `${path}/join`, guest, { nickname: ' Guest ' }),
    room('POST', `${path}/join`, guest, { nickname: ' Guest ' }),
  ])
  assert.equal(first.viewer?.id, repeated.viewer?.id)
  assert.equal(first.viewer?.nickname, 'Guest')
  const attempts = await Promise.all(Array.from({ length: 9 }, (_, index) =>
    request('POST', `${path}/join`, newToken(), { nickname: `Guest ${index}` }),
  ))
  assert.equal(attempts.filter(response => response.status < 300).length, 8)
  assert.deepEqual(attempts.filter(response => response.status >= 400).map(response => response.body.code), ['ROOM_FULL'])
  const named = await room('PATCH', `${path}/me`, host, { nickname: 'Host' })
  assert.equal(named.participants.length, 10)
  assert.deepEqual((await room('GET', path)).participants, [])
})

test('notifies both participants and starts one immutable roster from the host only', async () => {
  const host = newToken()
  const guest = newToken()
  const created = await room('POST', '', host)
  const path = `/${created.code}`
  await expectError('INVALID_INPUT', request('PATCH', `${path}/me`, host, { nickname: ' ' }))
  await room('PATCH', `${path}/me`, host, { nickname: 'Host' })
  await expectError('NOT_ENOUGH_PARTICIPANTS', request('POST', `${path}/start`, host))
  const hostSocket = connect(created.code, host)
  let guestSocket: ReturnType<typeof connect> | undefined
  try {
    await connected(hostSocket)
    const joinNotice = change(hostSocket)
    const joined = await room('POST', `${path}/join`, guest, { nickname: 'Guest' })
    assert.deepEqual(await joinNotice, { revision: joined.revision })
    await expectError('HOST_ONLY', request('POST', `${path}/start`, guest))
    guestSocket = connect(created.code, guest)
    await connected(guestSocket)
    const changes = Promise.all([change(hostSocket), change(guestSocket)])
    const [started, repeated] = await Promise.all([
      room('POST', `${path}/start`, host), room('POST', `${path}/start`, host),
    ])
    assert.equal(started.stage, 'genres')
    assert(started.roundId)
    assert.equal(started.roundId, repeated.roundId)
    assert.deepEqual(await changes, [{ revision: started.revision }, { revision: started.revision }])
    guestSocket.disconnect()
    guestSocket = connect(created.code, guest)
    await connected(guestSocket)
    const resumed = await room('GET', path, guest)
    assert.equal(resumed.viewer?.id, joined.viewer?.id)
    assert.equal(resumed.roundId, started.roundId)
    assert.deepEqual(resumed.participants, started.participants)
    await expectError('ROOM_STARTED', request('POST', `${path}/join`, newToken(), { nickname: 'Late' }))
    assert.equal((await room('POST', `${path}/join`, guest, { nickname: 'Guest' })).viewer?.id, joined.viewer?.id)
    assert.equal((await room('PATCH', `${path}/me`, host, { nickname: 'Host' })).revision, started.revision)
    await expectError('ROOM_STARTED', request('PATCH', `${path}/me`, host, { nickname: 'Changed' }))
    const roster = await pool!.query('SELECT participant_id FROM film_app.round_participants WHERE round_id = $1', [started.roundId])
    assert.equal(roster.rowCount, 2)
  } finally {
    hostSocket.disconnect()
    guestSocket?.disconnect()
  }
})

test('keeps the runtime database role from changing the schema', async () => {
  await assert.rejects(pool!.query('CREATE TABLE film_app.unexpected (id int)'), { code: '42501' })
})

test('reconnects automatically to the same room after a graceful server restart', async () => {
  const token = newToken()
  const created = await room('POST', '', token)
  const socket = connect(created.code, token, true)
  try {
    await connected(socket)
    const reconnected = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Socket did not reconnect after restart')), 5000)
      socket.once('connect', () => { clearTimeout(timeout); resolve() })
    })
    await app!.close()
    const { createApp } = await import('../src/app.js')
    app = await createApp({ pool: pool!, publicOrigin })
    await app.listen(Number(new URL(baseUrl).port), '127.0.0.1')
    await reconnected
    assert.equal((await room('GET', `/${created.code}`, token)).viewer?.id, created.viewer?.id)
  } finally {
    socket.disconnect()
  }
})

test('reports migration failure when the runtime credential cannot reach the schema', () => {
  const wrongUrl = new URL(migrationEnvironment.DATABASE_URL!)
  wrongUrl.password = newToken()
  assert.throws(() => execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
    env: { ...migrationEnvironment, DATABASE_URL: wrongUrl.href },
    stdio: 'pipe',
  }), { status: 1 })
})

function connect(code: string, token: string, reconnection = false) {
  return io(baseUrl, {
    transports: ['websocket'], auth: { code, token },
    extraHeaders: { Origin: publicOrigin }, reconnection,
    autoConnect: false,
  })
}

function connected(socket: ReturnType<typeof connect>) {
  return new Promise<void>((resolve, reject) => {
    socket.once('connect_error', reject)
    socket.once('connect', () => {
      socket.off('connect_error', reject)
      resolve()
    })
    socket.connect()
  })
}

function change(socket: ReturnType<typeof connect>) {
  return new Promise<{ revision: number }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for room change')), 3000)
    socket.once('room:changed', payload => {
      clearTimeout(timer)
      resolve(payload)
    })
  })
}
