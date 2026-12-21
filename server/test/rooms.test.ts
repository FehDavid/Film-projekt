import { seedCatalog } from './complete-catalog.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { INestApplication } from '@nestjs/common'
import EmbeddedPostgres from 'embedded-postgres'
import { Client, Pool } from 'pg'
import { io } from 'socket.io-client'
import type { RoomErrorCode, RoomSnapshot } from '../../shared/rooms.js'
import { forgetRoomToken, joinRoom, joinRoomByCode, leaveRoom, loadRoomInvite, readRoomToken } from '../../src/room-api.js'
import { isRoomSnapshot } from '../../src/room-snapshot.js'
import { MovieMetadataStore } from '../src/movie-metadata.js'
import { readMovieId, tokenHash } from '../src/room-input.js'
import { invalidMovieIds, validMovieIds } from './movie-id-cases.js'
import { Rooms } from '../src/rooms.js'
import { meter } from './database-meter.js'
import { measureLiveRound } from './live-round.js'
import { stopTestPostgres } from './stop-test-postgres.js'

const publicOrigin = 'http://127.0.0.1:5173'
const newToken = () => randomBytes(32).toString('hex')
const issuedTokens = new Map<string, string>()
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
    initdbFlags: ['--encoding=UTF8'],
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
  const seed = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await seed.connect()
  try { await seed.query(seedCatalog) } finally { await seed.end() }
  pool = new Pool({ connectionString: databaseUrl })
  app = await createApp({ pool, publicOrigin })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

after(async () => {
  await app?.close()
  await pool?.end()
  await stopTestPostgres(cluster, workingDir)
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
  const issuesToken = method === 'POST' && (path === '' || path === '/join-by-code' || /^\/[^/]+\/join$/.test(path))
  if (token) {
    if (issuesToken) headers['Idempotency-Key'] = token
    else headers.Authorization = `Bearer ${issuedTokens.get(token) ?? token}`
  }
  if (body) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${baseUrl}/api/rooms${path}`, {
    method, headers, body: body && JSON.stringify(body),
  })
  const payload = response.status === 204 ? null : await response.json()
  if (issuesToken && response.ok && token) {
    assert.match(payload.token, /^[a-f0-9]{64}$/)
    assert.notEqual(payload.token, token)
    assert.equal(payload.token, issuedTokens.get(token) ?? payload.token)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    issuedTokens.set(token, payload.token)
    return { status: response.status, body: payload.room }
  }
  return { status: response.status, body: payload }
}

async function room(method: string, path: string, token?: string, body?: object): Promise<RoomSnapshot> {
  const response = await request(method, path, token, body)
  assert(response.status >= 200 && response.status < 300, JSON.stringify(response))
  assert(isRoomSnapshot(response.body), `Frontend rejected the ${method} ${path} snapshot`)
  return response.body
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
  assert.match(first.joinCode!, /^[A-Z]{4}$/)
  assert.equal(first.joinCode, repeated.joinCode)
  assert.equal((await room('GET', `/${first.code}`)).joinCode, undefined)
  assert.equal(first.viewer?.id, repeated.viewer?.id)
  assert.equal(first.viewer?.role, 'host')
  assert.equal(first.viewer.nickname, null)
  assert.equal(first.stage, 'lobby')
  assert.deepEqual(first.participants, [])
  assert.equal(first.inviteUrl, `${publicOrigin}/?room=${first.code}`)
  assert.equal((await room('GET', `/${first.code}`)).viewer, null)
  assert.equal(first.round, null)
  await expectError('ROOM_CHANGED', request('PUT', `/${first.code}/preferences`, token, {
    roundId: randomUUID(),
    genres: ['horror'], familiarity: 'any',
  }))
  await expectError('ROOM_NOT_FOUND', request('GET', '/unknown-test-room-code'))
  await expectError('AUTH_REQUIRED', request('GET', `/${first.code}`, newToken()))
})

test('validates room input and never accepts the issuance key or extra socket identity fields', async () => {
  await expectError('INVALID_INPUT', request('POST', ''))
  const key = newToken()
  await expectError('INVALID_INPUT', request('POST', '', key, { role: 'host' }))
  await expectError('INVALID_INPUT', request('POST', '', key, []))
  const created = await room('POST', '', key)
  const path = `/${created.code}`
  await expectError('INVALID_INPUT', request('PATCH', `${path}/me`, key, { nickname: 'Host', role: 'host' }))
  await expectError('INVALID_INPUT', request('PATCH', `${path}/me`, key, { nickname: 'Control\u202Etext' }))
  const rejected = await fetch(`${baseUrl}/api/rooms${path}`, { headers: { Authorization: `Bearer ${key}` } })
  assert.equal(rejected.status, 401)
  assert.deepEqual(await rejected.json(), { code: 'AUTH_REQUIRED' })

  const socket = connect(created.code, key)
  socket.auth = { ...socket.auth, role: 'host' }
  try {
    await assert.rejects(connected(socket), /AUTH_REQUIRED/)
  } finally {
    socket.disconnect()
  }
})

function disconnected(socket: ReturnType<typeof connect>) {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for room disconnection')), 3000)
    socket.once('disconnect', reason => { clearTimeout(timer); resolve(reason) })
  })
}

test('authorizes lifecycle routes and disconnects room sockets after host deletion', async () => {
  const { host, guests: [guest], path, roundId } = await prepareRound(1)
  const code = path.slice(1)
  const socket = connect(code, guest.token)
  try {
    await connected(socket)
    assert.equal((await request('POST', `${path}/presence`, guest.token)).status, 204)
    await expectError('HOST_ONLY', request('POST', `${path}/close`, guest.token, { roundId }))
    await expectError('HOST_ONLY', request('DELETE', path, guest.token))
    const closed = change(socket)
    assert.equal((await room('POST', `${path}/close`, host, { roundId })).stage, 'closed')
    await closed
    await expectError('PREFERENCES_LOCKED', request('PUT', `${path}/preferences`, guest.token, { ...hostPreference, roundId }))
    const removed = disconnected(socket)
    assert.equal((await request('DELETE', path, host)).status, 204)
    assert.equal(await removed, 'io server disconnect')
    await expectError('ROOM_NOT_FOUND', request('GET', path))
  } finally {
    socket.disconnect()
  }
})

test('only the host can remove a guest in the current lobby and revoke that membership', async () => {
  const { host, guests: [guest, other], path, roundId } = await prepareRound(2)
  const remove = `${path}/participants/${guest.id}`
  const current = await room('GET', path, host)
  await expectError('ROOM_STARTED', request('DELETE', remove, host, { revision: current.revision }))
  const lobby = await room('POST', `${path}/restart`, host, { roundId })
  const body = { revision: lobby.revision }
  await expectError('AUTH_REQUIRED', request('DELETE', remove, undefined, body))
  await expectError('HOST_ONLY', request('DELETE', remove, other.token, body))
  await expectError('INVALID_INPUT', request('DELETE', remove, host, {}))
  await expectError('INVALID_INPUT', request('DELETE', remove, host, { ...body, role: 'host' }))
  await expectError('ROOM_CHANGED', request('DELETE', remove, host, { revision: current.revision }))
  await expectError('PARTICIPANT_NOT_REMOVABLE', request('DELETE', `${path}/participants/${lobby.viewer!.id}`, host, body))
  const kicked = connect(lobby.code, guest.token)
  const remaining = connect(lobby.code, other.token)
  try {
    await Promise.all([connected(kicked), connected(remaining)])
    const [updated, reason, event] = await Promise.all([
      room('DELETE', remove, host, body), disconnected(kicked), change(remaining),
    ])
    assert.equal(reason, 'io server disconnect')
    assert.deepEqual(event, { revision: lobby.revision + 1 })
    assert.equal(updated.revision, event.revision)
    assert.deepEqual(updated.participants, lobby.participants.filter(p => p.id !== guest.id))
    await expectError('AUTH_REQUIRED', request('GET', path, guest.token))
    await expectError('AUTH_REQUIRED', request('POST', `${path}/presence`, guest.token))
    await expectError('ROOM_CHANGED', request('POST', `${path}/start`, host, body))
    const next = await room('POST', `${path}/start`, host, { revision: updated.revision })
    assert.equal(next.round?.participants.length, 2)
    assert(!next.round.participants.some(p => p.id === guest.id))
  } finally {
    kicked.disconnect()
    remaining.disconnect()
  }
})

test('code and link guests share a lobby, retry safely and keep the same code across rounds', async () => {
  const host = newToken(), guest = newToken()
  const created = await room('POST', '', host)
  const path = `/${created.code}`
  const joinCode = created.joinCode!
  const join = (key: string, code = joinCode) => request('POST', '/join-by-code', key, { joinCode: code, nickname: 'Anna' })
  await expectError('INVALID_INPUT', join(guest, 'AB1D'))
  await expectError('INVALID_INPUT', join(guest, 'ABCDE'))
  await expectError('INVALID_INPUT', request('POST', '/join-by-code', guest, { joinCode, nickname: ' ' }))
  await room('PATCH', `${path}/me`, host, { nickname: 'Host' })
  const [first, retry] = await Promise.all([join(guest, joinCode.toLowerCase()), join(guest)])
  assert.equal(first.status, 200)
  assert.deepEqual(first.body, retry.body)
  assert.equal(first.body.code, created.code)
  assert.equal(first.body.joinCode, undefined)
  assert.equal(first.body.viewer.nickname, 'Anna')
  assert.equal(first.body.viewer.role, 'guest')
  assert.deepEqual(await room('GET', path, guest), first.body)
  const linked = await room('POST', `${path}/join`, newToken(), { nickname: 'Béla' })
  assert.equal(linked.participants.length, 3)
  const started = await room('POST', `${path}/start`, host)
  await expectError('ROOM_STARTED', join(newToken()))
  assert.equal((await join(guest)).body.viewer.id, first.body.viewer.id)
  const restarted = await room('POST', `${path}/restart`, host, { roundId: started.roundId })
  assert.equal(restarted.joinCode, joinCode)
  assert.equal((await join(newToken())).status, 200)
  assert.equal((await request('DELETE', path, host)).status, 204)
  await expectError('ROOM_NOT_FOUND', join(newToken()))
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
  await expectError('ROOM_FULL', request('POST', '/join-by-code', newToken(), { joinCode: created.joinCode, nickname: 'Late' }))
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

test('refreshes the catalog atomically while keeping frozen rounds and cached metadata', async () => {
  const { applyMovieCatalog, readMovieCatalog } = await import('../src/movie-catalog-refresh.js')
  const { genres } = await import('../../src/catalog.js')
  const owner = new Pool({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  const requestId = randomUUID()
  try {
    await owner.query("DELETE FROM film_app.movie_metadata WHERE movie_id LIKE 'complete-%'; DELETE FROM film_app.movie_catalog WHERE id LIKE 'complete-%'")
    await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity)
      VALUES ('refresh-old', 'tt99999001', 'Old Story', 1989, 94, $1, 'known'),
        ('refresh-keep', 'tt99999002', 'First Release', 1990, 100, $1, 'known')`, [Object.keys(genres)])
    await owner.query(`INSERT INTO film_app.movie_metadata_jobs (movie_id) VALUES ('refresh-old');
      INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating) VALUES ('refresh-old', 'tt99999001', 8.2)`)
    const before = await readMovieCatalog(owner)
    const old = before.find(movie => movie.id === 'refresh-old')!
    const keep = before.find(movie => movie.id === 'refresh-keep')!
    const frozen = { movies: [old], expanded: false }
    await owner.query('INSERT INTO film_app.solo_movie_rounds (request_id, selection) VALUES ($1, $2)', [requestId, frozen])
    const replacement = { ...keep, id: 'refresh-new', imdbId: 'tt99999003', title: 'Replacement', year: 2024, familiarity: 'hidden' as const }
    await assert.rejects(applyMovieCatalog(owner, before, []), /exactly 5000/i)
    await assert.rejects(applyMovieCatalog(owner, before, [keep, { ...replacement, id: keep.id }], 2, 2), /duplicate/i)
    await assert.rejects(applyMovieCatalog(owner, before, [keep, { ...replacement, genres: ['horror'] }], 2, 2), /coverage/i)
    assert.deepEqual(await readMovieCatalog(owner), before)
    await assert.rejects(applyMovieCatalog(owner, [], [keep, replacement], 2, 2), /changed/i)
    assert.deepEqual(await readMovieCatalog(owner), before)
    await applyMovieCatalog(owner, before, [keep, replacement], 2, 2)
    const after = await readMovieCatalog(owner)
    assert.deepEqual(after, [keep, replacement, { ...old, catalogActive: false }])
    const restored = { ...old, year: 1991, catalogActive: true, familiarity: 'hidden' as const }
    await assert.rejects(applyMovieCatalog(owner, after, [keep, { ...restored, id: 'refresh-changed' }], 2, 2), /existing movie ID/)
    await applyMovieCatalog(owner, after, [keep, restored], 2, 2)
    assert.deepEqual(await readMovieCatalog(owner), [keep, { ...replacement, catalogActive: false }, restored])
    await owner.query("UPDATE film_app.movie_catalog SET synopsis = 'Kézzel javított leírás.' WHERE id = $1", [keep.id])
    await applyMovieCatalog(owner, await readMovieCatalog(owner), [keep, replacement], 2, 2)
    assert.equal((await readMovieCatalog(owner)).find(movie => movie.id === keep.id)?.synopsis, 'Kézzel javított leírás.')
    assert.deepEqual((await owner.query('SELECT selection FROM film_app.solo_movie_rounds WHERE request_id = $1', [requestId])).rows[0].selection, frozen)
    assert.equal((await owner.query("SELECT imdb_rating FROM film_app.movie_metadata WHERE movie_id = 'refresh-old'")).rowCount, 1)
    assert.equal((await owner.query("SELECT * FROM film_app.movie_metadata_jobs WHERE movie_id = 'refresh-old'")).rowCount, 1)
  } finally {
    await owner.query('DELETE FROM film_app.solo_movie_rounds WHERE request_id = $1', [requestId])
    await owner.query("DELETE FROM film_app.movie_metadata WHERE movie_id = 'refresh-old'; DELETE FROM film_app.movie_catalog WHERE id LIKE 'refresh-%'")
    await owner.query(seedCatalog)
    await owner.end()
  }
})

test('starts a solo round from the database catalog and reuses the list on retry', async () => {
  const start = (body: object) => fetch(`${baseUrl}/api/movies/solo-rounds`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const requestId = randomUUID()
  const preference = { genres: ['crime', 'scifi', 'romance'], familiarity: 'known' }
  assert.equal((await start({ requestId: 'bad', preference })).status, 400)
  const tooMany = Array.from({ length: 51 }, (_, i) => 'complete-' + (i + 1))
  assert.equal((await start({ requestId, preference, excludeMovieIds: tooMany })).status, 400)
  const owner = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await owner.connect()
  try {
    await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, synopsis)
      SELECT 'catalog-test-' || n, 'tt900000' || n, 'Tesztfilm ' || n, 2020, CASE WHEN n = 1 THEN 60 ELSE 100 END,
        ARRAY['crime','scifi']::text[], 'known', 'Leírás: Tesztfilm ' || n FROM generate_series(1,10) AS n`)
    await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity)
      VALUES ('refresh-old', 'tt99999001', 'Old Story', 1989, 100, ARRAY['crime','scifi','romance'], 'known'),
        ('refresh-banned', 'tt1273235', 'Szerb film', 2010, 100, ARRAY['crime','scifi','romance'], 'known'),
        ('catalog-test-short', 'tt9000059', 'Short', 2020, 59, ARRAY['crime','scifi','romance'], 'known'),
        ('catalog-test-unknown', 'tt9000099', 'Unknown Runtime', 2020, NULL, ARRAY['crime','scifi','romance'], 'known'),
        ('catalog-test-special', 'tt0420737', 'Special', 2004, 90, ARRAY['crime','scifi','romance'], 'known')`)
    await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, catalog_active)
      VALUES ('catalog-test-archived', 'tt9000100', 'Archived', 2020, 100, ARRAY['crime','scifi','romance'], 'known', false)`)
    await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
      SELECT id, imdb_id, 'https://image.reeldb.io/' || imdb_id || '.jpg', 8.1
      FROM film_app.movie_catalog WHERE id LIKE 'catalog-test-%'`)
    const responses = await Promise.all([start({ requestId, preference }), start({ requestId, preference })])
    assert(responses.every(response => response.ok))
    const [first, repeated] = await Promise.all(responses.map(response => response.json()))
    assert.deepEqual(first, repeated)
    assert.equal(first.movies.length, 10)
    assert.equal(new Set(first.movies.map((movie: { id: string }) => movie.id)).size, 10)
    assert.deepEqual(new Set(first.movies.map((movie: { id: string }) => movie.id)),
      new Set(Array.from({ length: 10 }, (_, index) => `catalog-test-${index + 1}`)))
    assert.equal(first.movies.find((movie: { id: string }) => movie.id === 'catalog-test-1').duration, 60)
    assert(first.movies.every((movie: { title: string; synopsis: string }) => movie.synopsis === `Leírás: ${movie.title}`))
    await owner.query(`UPDATE film_app.movie_catalog SET catalog_active = false WHERE id = 'catalog-test-1'`)
    assert.deepEqual(await (await start({ requestId, preference })).json(), first)
  } finally {
    await owner.query("DELETE FROM film_app.movie_metadata WHERE movie_id LIKE 'catalog-test-%'")
    await owner.query(`DELETE FROM film_app.movie_catalog WHERE id LIKE 'catalog-test-%' OR id LIKE 'refresh-%'`).catch(() => {})
    await owner.end()
  }
})

test('rejects incomplete rounds and accepts repaired data on the next request', async () => {
  const owner = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await owner.connect()
  const start = () => fetch(`${baseUrl}/api/movies/solo-rounds`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: randomUUID(), preference: { genres: ['adventure'], familiarity: 'any' } }),
  })
  try {
    await owner.query(`UPDATE film_app.movie_catalog SET catalog_active = false
      WHERE id LIKE 'complete-%' AND split_part(id, '-', 2)::int > 10`)
    for (const [table, field, bad, good] of [
      ['movie_catalog', 'synopsis', null, 'Story 1'],
      ['movie_catalog', 'synopsis', '  \t\n', 'Story 1'],
      ['movie_metadata', 'imdb_rating', null, 7.5],
      ['movie_metadata', 'poster_url', null, 'https://image.tmdb.org/t/p/w500/tt8500001.jpg'],
      ['movie_metadata', 'imdb_id', 'tt9700001', 'tt8500001'],
    ] as const) {
      const update = `UPDATE film_app.${table} SET ${field} = $1 WHERE ${table === 'movie_catalog' ? 'id' : 'movie_id'} = 'complete-1'`
      await owner.query(update, [bad])
      const response = await start()
      assert.equal(response.status, 409)
      assert.equal((await response.json()).code, 'NOT_ENOUGH_MOVIES')
      await owner.query(update, [good])
    }
    const result = await start()
    assert.equal(result.status, 200)
    assert((await result.json()).movies.some((m: { id: string }) => m.id === 'complete-1'))
  } finally {
    await owner.query("UPDATE film_app.movie_catalog SET catalog_active = true WHERE id LIKE 'complete-%'")
    await owner.end()
  }
})

test('a sparse genre keeps its matches and fills the rest of a round from the complete catalog', async () => {
  const owner = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await owner.connect()
  try {
    await owner.query("UPDATE film_app.movie_catalog SET genres = ARRAY['crime'] WHERE id IN ('complete-1','complete-2')")
    const excludeMovieIds = Array.from({ length: 50 }, (_, i) => 'complete-' + (i + 3))
    const response = await fetch(`${baseUrl}/api/movies/solo-rounds`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: randomUUID(), preference: { genres: ['crime'], familiarity: 'any' }, excludeMovieIds }),
    })
    assert.equal(response.status, 200)
    const round = await response.json()
    assert.equal(round.expanded, true)
    const ids = round.movies.map((movie: { id: string }) => movie.id)
    assert.equal(new Set(ids).size, 10)
    assert.deepEqual(ids.slice(0, 2).sort(), ['complete-1', 'complete-2'])
    assert(ids.every((id: string) => !excludeMovieIds.includes(id)))
  } finally {
    await owner.query("UPDATE film_app.movie_catalog SET genres = ARRAY['horror','comedy','adventure'] WHERE id IN ('complete-1','complete-2')")
    await owner.end()
  }
})

test('fresh group rounds exclude an archived IMDb identity from the active selection', async () => {
  const owner = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await owner.connect()
  try {
    await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, catalog_active)
      VALUES ('archived-lotr', 'tt0120737', 'The Fellowship of the Ring', 2001, 178, ARRAY['action','adventure','fantasy'], 'known', false)`)
    const { host, guests: [guest], path, roundId } = await prepareRound(1)
    const preference = { genres: ['action', 'adventure', 'fantasy'], familiarity: 'known', roundId }
    await room('PUT', `${path}/preferences`, host, preference)
    const round = (await room('PUT', `${path}/preferences`, guest.token, preference)).round!
    assert.equal(round.movies.length, 10)
    assert(round.movies.every(movie => movie.duration !== null && movie.duration >= 60))
    assert(!round.movies.some(movie => movie.id === 'archived-lotr' || movie.id === 'the-lord-of-the-rings'))
  } finally {
    await owner.query("DELETE FROM film_app.movie_catalog WHERE id = 'archived-lotr'")
    await owner.end()
  }
})

async function prepareRound(guestCount: number) {
  const host = newToken()
  const created = await room('POST', '', host)
  const path = `/${created.code}`
  await room('PATCH', `${path}/me`, host, { nickname: 'Host' })
  const guests = []
  for (let index = 0; index < guestCount; index++) {
    const token = newToken()
    const joined = await room('POST', `${path}/join`, token, { nickname: `Guest ${index + 1}` })
    assert(joined.viewer)
    guests.push({ token, id: joined.viewer.id })
  }
  const started = await room('POST', `${path}/start`, host)
  assert(started.roundId)
  return { host, guests, path, started, roundId: started.roundId }
}

const hostPreference = { genres: ['horror', 'thriller'], familiarity: 'known' }
const guestPreference = { genres: ['comedy'], familiarity: 'hidden' }

test('lets the host remove a guest who submitted preferences while others are still choosing', async () => {
  const { host, guests: [submitted, pending], path, roundId } = await prepareRound(2)
  await room('PUT', `${path}/preferences`, host, { ...hostPreference, roundId })
  await room('PUT', `${path}/preferences`, submitted.token, { ...guestPreference, roundId })
  const remaining = await room('DELETE', `${path}/round-participants/${submitted.id}`, host, { roundId })
  assert.equal(remaining.stage, 'genres')
  assert.deepEqual(remaining.round?.participants.find(({ id }) => id === submitted.id), {
    id: submitted.id, nickname: 'Guest 1', role: 'guest', submitted: true, removed: true, voteCompleted: false,
  })
  const voting = await room('PUT', `${path}/preferences`, pending.token, { ...guestPreference, roundId })
  assert.equal(voting.stage, 'movies')
  assert.equal(voting.round?.movies.length, 10)
})

test('removes a partial ballot without changing the films or counting the removed votes', async () => {
  const { host, guests: [finished, partial], path, started, roundId } = await prepareRound(2)
  await room('PUT', `${path}/preferences`, host, { ...hostPreference, roundId })
  await room('PUT', `${path}/preferences`, finished.token, { ...guestPreference, roundId })
  const voting = await room('PUT', `${path}/preferences`, partial.token, { ...guestPreference, roundId })
  const movies = voting.round!.movies
  const votePath = (movieId: string) => `${path}/votes/${encodeURIComponent(movieId)}`
  await room('PUT', votePath(movies[0].id), partial.token, { vote: 'maybe', roundId })
  for (const [index, movie] of movies.entries()) {
    await room('PUT', votePath(movie.id), host, { vote: index === 0 ? 'watch' : 'seen', roundId })
    await room('PUT', votePath(movie.id), finished.token, { vote: 'seen', roundId })
  }
  const progress = await room('GET', path, host)
  assert.equal(progress.round?.result, null)
  assert.deepEqual(progress.round?.voting, { nextMovieId: null, completed: 2, total: 3 })
  assert.deepEqual(progress.round?.participants.map(({ voteCompleted }) => voteCompleted), [true, true, false])
  const remove = (id: string, token: string) => request('DELETE', `${path}/round-participants/${id}`, token, { roundId })
  await expectError('HOST_ONLY', remove(partial.id, finished.token))
  await expectError('PARTICIPANT_NOT_REMOVABLE', remove(started.viewer!.id, host))
  await expectError('PARTICIPANT_NOT_REMOVABLE', remove(finished.id, host))
  const recovered = await room('DELETE', `${path}/round-participants/${partial.id}`, host, { roundId })
  assert.deepEqual(recovered.round?.movies, movies)
  assert.deepEqual(recovered.round?.voting, { nextMovieId: null, completed: 2, total: 2 })
  assert.deepEqual(recovered.round?.result?.shortlist[0]?.counts, { watch: 1, maybe: 0, skip: 0, seen: 1 })
  assert.equal((await room('GET', path, partial.token)).round?.viewerRemoved, true)
  await expectError('PARTICIPANT_REMOVED', request('PUT', votePath(movies[1].id), partial.token, { vote: 'watch', roundId }))
  const archivedVote = await pool!.query('SELECT vote FROM film_app.round_votes WHERE round_id = $1 AND participant_id = $2',
    [roundId, partial.id])
  assert.deepEqual(archivedVote.rows, [{ vote: 'maybe' }])
})

test('restarts the same invite with a selected roster and rejects writes for its archived round', async () => {
  const { host, guests: [first, second], path, started, roundId } = await prepareRound(2)
  await room('PUT', `${path}/preferences`, host, { ...hostPreference, roundId })
  await room('PUT', `${path}/preferences`, first.token, { ...guestPreference, roundId })
  const list = await room('PUT', `${path}/preferences`, second.token, { ...guestPreference, roundId })
  const votePath = `${path}/votes/${encodeURIComponent(list.round!.movies[0].id)}`
  await room('PUT', votePath, second.token, { vote: 'watch', roundId })
  const removed = await room('DELETE', `${path}/round-participants/${second.id}`, host, { roundId })

  await expectError('AUTH_REQUIRED', request('POST', `${path}/restart`, undefined, { roundId }))
  await expectError('HOST_ONLY', request('POST', `${path}/restart`, first.token, { roundId }))
  const socket = connect(started.code, first.token)
  let lobby: RoomSnapshot
  try {
    await connected(socket)
    const notice = change(socket)
    lobby = await room('POST', `${path}/restart`, host, { roundId })
    assert.deepEqual(await notice, { revision: lobby.revision })
  } finally {
    socket.disconnect()
  }
  assert.equal(lobby.stage, 'lobby')
  assert.equal(lobby.round, null)
  assert.equal(lobby.roundId, null)
  assert.equal(lobby.inviteUrl, started.inviteUrl)
  assert.deepEqual(lobby.participants, started.participants)
  assert.equal(lobby.revision, removed.revision + 1)
  const returned = await room('GET', path, second.token)
  assert.equal(returned.viewer?.id, second.id)
  assert.deepEqual(returned.participants, lobby.participants)
  const publicLobby = await room('GET', path)
  const { joinCode, ...sharedLobby } = lobby
  assert.equal(joinCode, started.joinCode)
  assert.deepEqual(publicLobby, { ...sharedLobby, viewer: null, participants: [] })
  const archived = await pool!.query(`SELECT superseded_at IS NOT NULL AS archived,
      (SELECT count(*)::int FROM film_app.round_movies WHERE round_id = $1) AS movies,
      (SELECT count(*)::int FROM film_app.round_votes WHERE round_id = $1) AS votes,
      (SELECT count(*)::int FROM film_app.round_participants WHERE round_id = $1 AND genres IS NOT NULL) AS preferences
    FROM film_app.rounds WHERE id = $1`, [roundId])
  assert.deepEqual(archived.rows, [{ archived: true, movies: 10, votes: 1, preferences: 3 }])
  await expectError('ROOM_CHANGED', request('PUT', votePath, second.token, { vote: 'watch', roundId }))
  await expectError('ROOM_CHANGED', request('POST', `${path}/start`, host))
  await expectError('ROOM_CHANGED', request('POST', `${path}/start`, host, {
    participantIds: [first.id], revision: removed.revision,
  }))
  await expectError('NOT_ENOUGH_PARTICIPANTS', request('POST', `${path}/start`, host, {
    participantIds: [], revision: lobby.revision,
  }))
  await expectError('INVALID_INPUT', request('POST', `${path}/start`, host, {
    participantIds: [first.id, randomUUID()], revision: lobby.revision,
  }))
  const next = await room('POST', `${path}/start`, host, { participantIds: [first.id], revision: lobby.revision })
  assert(next.roundId && next.roundId !== roundId)
  assert.equal(next.revision, lobby.revision + 1)
  assert.deepEqual(next.round?.participants.map(({ id }) => id), [started.viewer!.id, first.id])
  assert.equal((await room('GET', path, second.token)).round, null)
  await expectError('ROOM_CHANGED', request('PUT', `${path}/preferences`, host, { ...hostPreference, roundId }))
  await expectError('ROOM_CHANGED', request('DELETE', `${path}/round-participants/${first.id}`, host, { roundId }))
  await expectError('ROOM_CHANGED', request('POST', `${path}/restart`, host, { roundId }))
  assert.deepEqual(await room('GET', path, host), next)
  await room('PUT', `${path}/preferences`, host, { ...hostPreference, roundId: next.roundId })
  await room('PUT', `${path}/preferences`, first.token, { ...guestPreference, roundId: next.roundId })
  const nextList = await room('GET', path, host)
  const previousIds = new Set(list.round!.movies.map(m => m.id))
  assert(nextList.round!.movies.every(m => !previousIds.has(m.id)))
  const nextVotePath = `${path}/votes/${encodeURIComponent(nextList.round!.movies[0].id)}`
  await expectError('ROOM_CHANGED', request('PUT', nextVotePath, host, { vote: 'watch', roundId }))
  await expectError('AUTH_REQUIRED', request('PUT', nextVotePath, second.token, { vote: 'watch', roundId: next.roundId }))
  assert.deepEqual(await room('GET', path, host), nextList)
  await room('PUT', nextVotePath, host, { vote: 'watch', roundId: next.roundId })
})

test('starts a restarted round with every guest using only the current lobby revision', async () => {
  const { host, guests, path, started, roundId } = await prepareRound(2)
  const lobby = await room('POST', `${path}/restart`, host, { roundId })
  const lateToken = newToken()
  const joined = await room('POST', `${path}/join`, lateToken, { nickname: 'Late guest' })
  await expectError('ROOM_CHANGED', request('POST', `${path}/start`, host, { revision: lobby.revision }))
  await expectError('HOST_ONLY', request('POST', `${path}/start`, lateToken, { revision: joined.revision }))

  const restarted = await room('POST', `${path}/start`, host, { revision: joined.revision })
  assert(restarted.roundId && restarted.roundId !== roundId)
  assert.deepEqual(new Set(restarted.round?.participants.map(({ id }) => id)),
    new Set([started.viewer!.id, ...guests.map(({ id }) => id), joined.viewer!.id]))
  assert.equal((await room('GET', path, lateToken)).roundId, restarted.roundId)
})

test('stores only valid preferences and makes the submitted answers recoverable and private', async () => {
  const { host, guests: [guest], path, started, roundId } = await prepareRound(1)
  const preferencePath = `${path}/preferences`
  assert(started.round)
  assert.equal(started.round.participants.length, 2)
  assert.equal(started.round.myPreference, null)
  for (const body of [
    { genres: [], familiarity: 'known' },
    { genres: ['unknown'], familiarity: 'known' },
    { genres: ['horror', 'horror'], familiarity: 'known' },
    { genres: ['horror', 'comedy', 'thriller', 'drama'], familiarity: 'known' },
    { genres: ['horror'], familiarity: 'other' },
  ]) await expectError('INVALID_INPUT', request('PUT', preferencePath, host, { ...body, roundId }))
  await expectError('INVALID_INPUT', request('PUT', preferencePath, host, hostPreference))
  await expectError('AUTH_REQUIRED', request('PUT', preferencePath, newToken(), { ...hostPreference, roundId }))
  const saved = await room('PUT', preferencePath, host, { ...hostPreference, roundId })
  assert.equal(saved.stage, 'genres')
  assert.deepEqual(saved.round?.myPreference, hostPreference)
  assert.equal(saved.round?.participants.filter(participant => participant.submitted).length, 1)
  assert.deepEqual((await room('GET', path, host)).round?.myPreference, hostPreference)
  assert.equal((await room('GET', path, guest.token)).round?.myPreference, null)
  assert.equal((await room('GET', path)).round, null)
  await expectError('PREFERENCES_LOCKED', request('PUT', preferencePath, host, { ...guestPreference, roundId }))
})

test('concurrent submissions publish one identical ordered list with ten distinct movies', async () => {
  const { host, guests: [guest], path, started, roundId } = await prepareRound(1)
  const preferencePath = `${path}/preferences`
  const hostSocket = connect(started.code, host)
  try {
    await connected(hostSocket)
    const changed = change(hostSocket)
    await Promise.all([
      room('PUT', preferencePath, host, { ...hostPreference, roundId }),
      room('PUT', preferencePath, guest.token, { ...guestPreference, roundId }),
      room('PUT', preferencePath, guest.token, { ...guestPreference, roundId }),
    ])
    assert((await changed).revision > started.revision)
    const [hostView, guestView] = await Promise.all([room('GET', path, host), room('GET', path, guest.token)])
    assert.equal(hostView.stage, 'movies')
    assert.equal(guestView.stage, 'movies')
    assert(hostView.round && guestView.round)
    const movieIds = hostView.round.movies.map(movie => movie.id)
    assert.equal(movieIds.length, 10)
    assert.equal(new Set(movieIds).size, 10)
    assert.deepEqual(guestView.round.movies, hostView.round.movies)
    assert.equal(guestView.round.expanded, hostView.round.expanded)
    assert.deepEqual(guestView.round.myPreference, guestPreference)
    const retry = await room('PUT', preferencePath, host, {
      ...hostPreference, genres: [...hostPreference.genres].reverse(), roundId,
    })
    assert.equal(retry.revision, hostView.revision)
    assert.deepEqual(retry.round?.movies, hostView.round.movies)
    assert.equal((await room('POST', `${path}/start`, host)).roundId, started.roundId)
    const stored = await pool!.query(
      'SELECT movie_id FROM film_app.round_movies WHERE round_id = $1 ORDER BY position',
      [started.roundId],
    )
    assert.deepEqual(stored.rows.map(row => row.movie_id), movieIds)
  } finally {
    hostSocket.disconnect()
  }
})

test('only the host can remove an unsubmitted guest while preserving two active members', async () => {
  const { host, guests: [first, second], path, roundId } = await prepareRound(2)
  const participantPath = (id: string) => `${path}/round-participants/${id}`
  await expectError('HOST_ONLY', request('DELETE', participantPath(second.id), first.token, { roundId }))
  await expectError('INVALID_INPUT', request('DELETE', participantPath(second.id), host))
  const removed = await room('DELETE', participantPath(second.id), host, { roundId })
  assert.equal(removed.round?.participants.filter(participant => !participant.removed).length, 2)
  assert.equal((await room('DELETE', participantPath(second.id), host, { roundId })).revision, removed.revision)
  await expectError('NOT_ENOUGH_PARTICIPANTS', request('DELETE', participantPath(first.id), host, { roundId }))
  const removedView = await room('GET', path, second.token)
  assert.equal(removedView.round?.viewerRemoved, true)
  assert.deepEqual(removedView.round?.participants, [])
  assert.deepEqual(removedView.round?.movies, [])
  await expectError('PARTICIPANT_REMOVED', request('PUT', `${path}/preferences`, second.token, { ...guestPreference, roundId }))
})

test('removing the last unsubmitted guest releases the shared list for the remaining members', async () => {
  const { host, guests: [ready, pending], path, roundId } = await prepareRound(2)
  await room('PUT', `${path}/preferences`, host, { ...hostPreference, roundId })
  const waiting = await room('PUT', `${path}/preferences`, ready.token, { ...guestPreference, roundId })
  assert.equal(waiting.stage, 'genres')
  const list = await room('DELETE', `${path}/round-participants/${pending.id}`, host, { roundId })
  assert.equal(list.stage, 'movies')
  assert.equal(list.round?.movies.length, 10)
  assert.deepEqual((await room('GET', path, ready.token)).round?.movies, list.round?.movies)
  assert.deepEqual((await room('GET', path, pending.token)).round?.movies, [])
})

async function openVoting(
  preferences = [hostPreference, guestPreference],
  removeGuest = false,
) {
  const { host, guests: [guest, removed], path, roundId } = await prepareRound(removeGuest ? 2 : 1)
  if (removed) await room('DELETE', `${path}/round-participants/${removed.id}`, host, { roundId })
  await room('PUT', `${path}/preferences`, host, { ...preferences[0], roundId })
  const list = await room('PUT', `${path}/preferences`, guest.token, { ...preferences[1], roundId })
  assert(list.round && list.roundId)
  return {
    host, guest, removed, path, code: list.code, roundId: list.roundId,
    movies: list.round.movies, revision: list.revision,
    votePath: (movieId: string) => `${path}/votes/${encodeURIComponent(movieId)}`,
  }
}

test('movie IDs use the same limits in API input and metadata queries', async () => {
  for (const id of [...validMovieIds, ...invalidMovieIds]) {
    const valid = validMovieIds.includes(id)
    if (valid) assert.equal(readMovieId(id), id)
    else assert.throws(() => readMovieId(id), { code: 'INVALID_INPUT' })
    const response = await fetch(`${baseUrl}/api/movies/metadata?ids=${encodeURIComponent(id)}`)
    assert.equal(response.status, valid ? 200 : 400, id)
  }
})

test('special movie IDs survive a complete two-player vote and metadata lookup', async () => {
  const owner = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await owner.connect()
  try {
    await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, synopsis)
      SELECT id, 'tt980000' || n, 'Film ' || n, 2020, 100, ARRAY['drama'], 'known', 'Story ' || n
      FROM unnest($1::text[]) WITH ORDINALITY AS films(id, n)`, [validMovieIds])
    await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
      SELECT id, imdb_id, 'https://image.reeldb.io/' || imdb_id || '.jpg', 8.1
      FROM film_app.movie_catalog WHERE id = ANY($1::text[])`, [validMovieIds])
    const preference = { genres: ['drama'], familiarity: 'known' }
    const { host, guest, path, roundId, movies, votePath } = await openVoting([preference, preference])
    assert.deepEqual(new Set(movies.map(movie => movie.id)), new Set(validMovieIds))
    const favorites = ['__proto__', 'constructor']
    for (const token of [host, guest.token]) {
      for (const { id } of movies) {
        const vote = favorites.includes(id) ? 'watch' : 'skip'
        const saved = await room('PUT', votePath(id), token, { roundId, vote })
        assert.equal(saved.round?.metadata?.[id].imdbRating, 8.1)
      }
    }
    const result = (await room('GET', path, host)).round!.result!
    assert.equal(result.completed, 2)
    assert.deepEqual(result.shortlist.map(entry => entry.movie.id).sort(), favorites)
    assert.ok(result.shortlist.every(entry => entry.counts.watch === 2))
  } finally {
    await owner.query('DELETE FROM film_app.movie_metadata WHERE movie_id = ANY($1::text[])', [validMovieIds])
    await owner.query('DELETE FROM film_app.movie_catalog WHERE id = ANY($1::text[])', [validMovieIds])
    await owner.end()
  }
})

test('each new vote including the last uses at most eight SQL commands inside a measured room lock', async context => {
  const { host, guest, code, roundId, movies, revision } = await openVoting()
  // Keep unrelated HTTP requests and background jobs out of the per-vote totals.
  const isolated = new Pool({ connectionString: migrationEnvironment.DATABASE_URL, max: 1 })
  context.after(() => isolated.end())
  const db = await meter(isolated)
  context.after(() => db.stop())
  const events: number[] = []
  const rooms = new Rooms(isolated, publicOrigin, (_, value) => events.push(value), app!.get(MovieMetadataStore))
  const counts: number[] = []
  for (const token of [host, guest.token]) {
    const hash = tokenHash(issuedTokens.get(token))
    for (const movie of movies) {
      const before = db.read()
      const saved = await rooms.submitVote(code, hash, roundId, movie.id, 'watch')
      const after = db.read()
      counts.push(after.sql - before.sql)
      assert.equal(saved.revision, revision + counts.length)
      assert(after.lockWaitMs > before.lockWaitMs && after.lockHeldMs > before.lockHeldMs)
      if (movie === movies.at(-1)) {
        assert.deepEqual(await rooms.submitVote(code, hash, roundId, movie.id, 'watch'), saved)
        assert.equal(events.length, counts.length)
      }
    }
  }
  assert(counts.every(count => count > 0 && count <= 8), JSON.stringify(counts))
})

test('a queued vote sees the previous movie committed while waiting for the room lock', async () => {
  const { code, guest, movies, roundId, revision, votePath } = await openVoting()
  const blocker = await pool!.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('UPDATE film_app.rooms SET revision = revision + 1 WHERE code = $1', [code])
    const queued = request('PUT', votePath(movies[1].id), guest.token, { roundId, vote: 'maybe' })
    const deadline = performance.now() + 5000
    while (true) {
      const waiting = await blocker.query(
        'SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))')
      if (waiting.rowCount) break
      assert(performance.now() < deadline, 'Vote did not wait for the room row')
      await delay(5)
    }
    await blocker.query(
      `INSERT INTO film_app.round_votes (round_id, participant_id, movie_id, vote) VALUES ($1, $2, $3, 'watch')`,
      [roundId, guest.id, movies[0].id])
    await blocker.query('COMMIT')
    const saved = await queued
    assert.equal(saved.status, 200)
    assert.equal(saved.body.revision, revision + 2)
    assert.equal(saved.body.round.voting.nextMovieId, movies[2].id)
  } finally {
    blocker.release(true)
  }
})

test('persists an ordered vote once under concurrent retries and returns the first unanswered movie', async () => {
  const { host, guest, path, code, roundId, movies, revision, votePath } = await openVoting()
  const [first, second, third] = movies
  const guestBefore = await room('GET', path, guest.token)
  const hostSocket = connect(code, host)
  const secondTab = connect(code, host)
  try {
    await Promise.all([connected(hostSocket), connected(secondTab)])
    const [notification, otherTabNotification, retries] = await Promise.all([
      change(hostSocket),
      change(secondTab),
      Promise.all([
        room('PUT', votePath(first.id), host, { vote: 'seen', roundId }),
        room('PUT', votePath(first.id), host, { vote: 'seen', roundId }),
      ]),
    ])
    assert.strictEqual(notification.revision, revision + 1)
    assert.deepEqual(otherTabNotification, { revision: revision + 1 })
    for (const snapshot of retries) {
      assert.strictEqual(snapshot.revision, revision + 1)
      assert.deepEqual(snapshot.round?.voting, { nextMovieId: second.id, completed: 0, total: 2 })
    }
    const reloaded = await room('GET', path, host)
    assert.deepEqual(reloaded.round?.voting, retries[0].round?.voting)
    assert.deepEqual(reloaded.round?.movies, movies)
    assert.deepEqual(await room('GET', path, guest.token), { ...guestBefore, revision: revision + 1 })
    assert.equal((await room('GET', path)).round, null)

    const race = await Promise.all([
      request('PUT', votePath(second.id), host, { vote: 'watch', roundId }),
      request('PUT', votePath(second.id), host, { vote: 'skip', roundId }),
    ])
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409])
    assert.equal(race.find(({ status }) => status === 409)?.body.code, 'VOTE_CONFLICT')
    assert.deepEqual((await room('GET', path, host)).round?.voting,
      { nextMovieId: third.id, completed: 0, total: 2 })
    const stored = await pool!.query('SELECT count(*)::int AS total FROM film_app.round_votes WHERE round_id = $1', [roundId])
    assert.equal(stored.rows[0].total, 2)
  } finally {
    hostSocket.disconnect()
    secondTab.disconnect()
  }
})

test('restricts votes to valid choices by active members for the current frozen movie', async () => {
  const { host: waitingHost, path: waitingPath, roundId: waitingRoundId } = await prepareRound(1)
  const { host, guest, removed, path, movies, revision, roundId, votePath } = await openVoting(undefined, true)
  const other = await openVoting([
    { genres: ['animation'], familiarity: 'any' },
    { genres: ['animation'], familiarity: 'any' },
  ])
  const otherMovie = other.movies.find(movie => !movies.some(selected => selected.id === movie.id))
  assert(otherMovie)
  const vote = { vote: 'watch', roundId }
  const firstPath = votePath(movies[0].id)
  await expectError('VOTING_NOT_OPEN', request('PUT', `${waitingPath}/votes/${movies[0].id}`, waitingHost, {
    ...vote, roundId: waitingRoundId,
  }))
  await expectError('AUTH_REQUIRED', request('PUT', firstPath, undefined, vote))
  await expectError('AUTH_REQUIRED', request('PUT', firstPath, other.host, vote))
  await expectError('AUTH_REQUIRED', request('PUT', firstPath, other.host, { ...vote, roundId: other.roundId }))
  await expectError('ROOM_CHANGED', request('PUT', firstPath, host, { ...vote, roundId: other.roundId }))
  await expectError('PARTICIPANT_REMOVED', request('PUT', firstPath, removed.token, vote))
  for (const body of [{}, { vote: 'unknown' }, { vote: ['watch'] }, { vote: 'constructor' }]) {
    await expectError('INVALID_INPUT', request('PUT', firstPath, host, { ...body, roundId }))
  }
  await expectError('INVALID_INPUT', request('PUT', firstPath, host, { vote: vote.vote }))
  await expectError('MOVIE_NOT_IN_ROUND', request('PUT', votePath(otherMovie.id), host, vote))
  await expectError('VOTE_OUT_OF_ORDER', request('PUT', votePath(movies[1].id), host, vote))
  await expectError('NOT_ENOUGH_PARTICIPANTS', request('DELETE', `${path}/round-participants/${guest.id}`, host, { roundId }))
  assert.equal((await room('GET', path, host)).revision, revision)
  assert.equal((await room('GET', path, removed.token)).round?.voting, null)
})

test('shares results once every active ballot is complete', async () => {
  const { host, guest, removed, path, code, movies, roundId, votePath } = await openVoting(undefined, true)
  const [first, second] = movies
  const last = movies.at(-1)!
  assert.equal((await room('GET', path, host)).round?.result, null)
  for (const movie of movies.slice(0, -1)) {
    const saved = await room('PUT', votePath(movie.id), host, { vote: movie === first ? 'watch' : 'seen', roundId })
    assert.equal(saved.round?.voting?.completed, 0)
  }
  const finished = await room('PUT', votePath(last.id), host, { vote: 'seen', roundId })
  assert.deepEqual(finished.round?.voting, { nextMovieId: null, completed: 1, total: 2 })
  assert.equal(finished.round?.result, null)
  const waiting = await room('GET', path, guest.token)
  assert.deepEqual(waiting.round?.voting, { nextMovieId: first.id, completed: 1, total: 2 })
  assert.equal(waiting.round?.result, null)

  for (const movie of movies.slice(0, -1)) {
    await room('PUT', votePath(movie.id), guest.token, { vote: movie === second ? 'maybe' : 'skip', roundId })
  }
  const hostSocket = connect(code, host)
  const guestSocket = connect(code, guest.token)
  let finalVote: RoomSnapshot
  try {
    await Promise.all([connected(hostSocket), connected(guestSocket)])
    const notifications = Promise.all([change(hostSocket), change(guestSocket)])
    finalVote = await room('PUT', votePath(last.id), guest.token, { vote: 'skip', roundId })
    assert.deepEqual(await notifications, [{ revision: finalVote.revision }, { revision: finalVote.revision }])
  } finally {
    hostSocket.disconnect()
    guestSocket.disconnect()
  }

  const latest = await room('GET', path, host)
  assert.equal(latest.stage, 'movies')
  assert.deepEqual(latest.round?.movies, movies)
  assert.deepEqual(latest.round?.voting, { nextMovieId: null, completed: 2, total: 2 })
  assert.deepEqual(latest.round?.result, {
    kind: 'partial',
    completed: 2,
    cutoffTied: false,
    shortlist: [
      {
        rank: 1, movie: first, counts: { watch: 1, maybe: 0, skip: 1, seen: 0 },
        details: [{ name: 'Host', vote: 'watch' }, { name: 'Guest 1', vote: 'skip' }],
      },
      {
        rank: 2, movie: second, counts: { watch: 0, maybe: 1, skip: 0, seen: 1 },
        details: [{ name: 'Host', vote: 'seen' }, { name: 'Guest 1', vote: 'maybe' }],
      },
    ],
  })
  assert.deepEqual(finalVote.round?.result, latest.round?.result)
  assert.deepEqual(await room('GET', path, guest.token), finalVote)
  assert.deepEqual(await room('PUT', votePath(last.id), guest.token, { vote: 'skip', roundId }), finalVote)
  await expectError('VOTE_CONFLICT', request('PUT', votePath(first.id), host, { vote: 'maybe', roundId }))

  assert.equal((await room('GET', path)).round, null)
  assert.equal((await room('GET', path, removed.token)).round?.result, null)
  const outsider = newToken()
  await room('POST', '', outsider)
  await expectError('AUTH_REQUIRED', request('GET', path, outsider))
})

test('upgrades existing rounds and opens voting on an already frozen movie list', async () => {
  const administrator = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await administrator.connect()
  try {
    await administrator.query('CREATE DATABASE film_legacy_upgrade')
  } finally {
    await administrator.end()
  }

  const adminUrl = new URL(migrationEnvironment.MIGRATION_DATABASE_URL!)
  const runtimeUrl = new URL(migrationEnvironment.DATABASE_URL!)
  adminUrl.pathname = runtimeUrl.pathname = '/film_legacy_upgrade'
  const legacy = new Client({ connectionString: adminUrl.href })
  const host = newToken()
  const frozenHost = newToken()
  const frozenGuest = newToken()
  const frozenMovies = Array.from({ length: 10 }, (_, index) => ({
    id: `frozen-${10 - index}`,
    title: `Frozen movie ${10 - index}`,
    year: 2000,
    duration: 100,
    genres: ['comedy'],
    familiarity: 'known',
    synopsis: 'Previously selected movie.',
  }))
  let roundId: string
  let frozenRoundId: string
  await legacy.connect()
  try {
    await legacy.query(`CREATE SCHEMA film_app;
      CREATE TABLE film_app.schema_migrations (
        filename text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      );`)
    const applyLegacyMigration = async (filename: string) => {
      const sql = (await readFile(`server/migrations/${filename}`, 'utf8')).replace(/\r\n/g, '\n')
      await legacy.query(sql)
      await legacy.query('INSERT INTO film_app.schema_migrations (filename, checksum) VALUES ($1, $2)',
        [filename, createHash('sha256').update(sql).digest('hex')])
    }
    await applyLegacyMigration('001_create_rooms.sql')
    const { rows: [roomRow] } = await legacy.query(
      "INSERT INTO film_app.rooms (code, stage, revision) VALUES ('legacy-started', 'genres', 7) RETURNING id",
    )
    await legacy.query(`INSERT INTO film_app.participants (room_id, role, nickname, token_hash)
      VALUES ($1, 'host', 'Host', $2), ($1, 'guest', 'Guest', $3)`,
      [roomRow.id, createHash('sha256').update(host).digest('hex'), newToken()])
    const { rows: [roundRow] } = await legacy.query('INSERT INTO film_app.rounds (room_id) VALUES ($1) RETURNING id', [roomRow.id])
    roundId = roundRow.id
    await legacy.query(`INSERT INTO film_app.round_participants (round_id, participant_id)
      SELECT $1, id FROM film_app.participants WHERE room_id = $2`, [roundId, roomRow.id])

    await applyLegacyMigration('002_round_preferences.sql')
    const { rows: [frozenRoom] } = await legacy.query(
      "INSERT INTO film_app.rooms (code, stage, revision) VALUES ('legacy-frozen', 'movies', 11) RETURNING id",
    )
    await legacy.query(`INSERT INTO film_app.participants (room_id, role, nickname, token_hash)
      VALUES ($1, 'host', 'Host', $2), ($1, 'guest', 'Host', $3)`,
      [frozenRoom.id, createHash('sha256').update(frozenHost).digest('hex'), createHash('sha256').update(frozenGuest).digest('hex')],
    )
    const { rows: [frozenRound] } = await legacy.query(
      'INSERT INTO film_app.rounds (room_id, expanded) VALUES ($1, true) RETURNING id', [frozenRoom.id],
    )
    frozenRoundId = frozenRound.id
    await legacy.query(`INSERT INTO film_app.round_participants (round_id, participant_id, genres, familiarity)
      SELECT $1, id, ARRAY['comedy'], 'known' FROM film_app.participants WHERE room_id = $2`,
      [frozenRoundId, frozenRoom.id])
    await legacy.query(`INSERT INTO film_app.round_movies (round_id, position, movie_id, movie)
      SELECT $1, position::int, movie ->> 'id', movie
      FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS selected(movie, position)`,
      [frozenRoundId, JSON.stringify(frozenMovies)])
  } finally {
    await legacy.end()
  }

  execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
    env: { ...migrationEnvironment, MIGRATION_DATABASE_URL: adminUrl.href, DATABASE_URL: runtimeUrl.href },
  })
  const upgradedPool = new Pool({ connectionString: runtimeUrl.href })
  const { createApp } = await import('../src/app.js')
  const upgradedApp = await createApp({ pool: upgradedPool, publicOrigin })
  try {
    const { rows: [presence] } = await upgradedPool.query<{ initialized: number }>(
      'SELECT count(last_seen_at)::int AS initialized FROM film_app.participants',
    )
    assert.equal(presence.initialized, 4)
    await upgradedApp.listen(0, '127.0.0.1')
    const url = `${await upgradedApp.getUrl()}/api/rooms/legacy-started`
    const headers = { Authorization: `Bearer ${host}` }
    const response = await fetch(url, { headers })
    assert.equal(response.status, 200)
    const snapshot: RoomSnapshot = await response.json()
    assert.equal(snapshot.stage, 'genres')
    assert.equal(snapshot.roundId, roundId)
    assert.equal(snapshot.revision, 7)
    assert.equal(snapshot.round?.participants.length, 2)
    assert.equal(snapshot.round?.myPreference, null)
    assert.equal(snapshot.round?.voting, null)
    assert.equal(snapshot.round?.result, null)
    const saved = await fetch(`${url}/preferences`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...hostPreference, roundId }),
    })
    assert.equal(saved.status, 200)
    assert.deepEqual((await saved.json()).round.myPreference, hostPreference)

    const frozenUrl = `${await upgradedApp.getUrl()}/api/rooms/legacy-frozen`
    const frozenHeaders = { Authorization: `Bearer ${frozenHost}` }
    const frozenResponse = await fetch(frozenUrl, { headers: frozenHeaders })
    assert.equal(frozenResponse.status, 200)
    const frozen: RoomSnapshot = await frozenResponse.json()
    assert.equal(frozen.roundId, frozenRoundId)
    assert.equal(frozen.revision, 11)
    assert.equal(frozen.round?.expanded, true)
    assert.deepEqual(frozen.round?.movies, frozenMovies)
    assert.deepEqual(frozen.round?.voting, { nextMovieId: frozenMovies[0].id, completed: 0, total: 2 })
    const votedResponse = await fetch(`${frozenUrl}/votes/${frozenMovies[0].id}`, {
      method: 'PUT',
      headers: { ...frozenHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ vote: 'watch', roundId: frozenRoundId }),
    })
    assert.equal(votedResponse.status, 200)
    const voted: RoomSnapshot = await votedResponse.json()
    assert.equal(voted.revision, 12)
    assert.deepEqual(voted.round?.movies, frozenMovies)
    assert.deepEqual(voted.round?.voting, { nextMovieId: frozenMovies[1].id, completed: 0, total: 2 })

    await upgradedPool.query(`INSERT INTO film_app.round_votes (round_id, participant_id, movie_id, vote)
      SELECT entry.round_id, entry.participant_id, candidate.movie_id,
        CASE
          WHEN candidate.position IN (1, 7) AND member.role = 'host' THEN 'watch'
          WHEN candidate.position IN (4, 10) AND member.role = 'guest' THEN 'watch'
          WHEN candidate.position IN (1, 4, 7, 10) THEN 'maybe'
          ELSE 'seen'
        END
      FROM film_app.round_participants AS entry
      JOIN film_app.participants AS member ON member.id = entry.participant_id
      JOIN film_app.round_movies AS candidate ON candidate.round_id = entry.round_id
      WHERE entry.round_id = $1
      ON CONFLICT DO NOTHING`, [frozenRoundId])
    const completedResponse = await fetch(frozenUrl, { headers: frozenHeaders })
    assert.equal(completedResponse.status, 200)
    const completed: RoomSnapshot = await completedResponse.json()
    assert.deepEqual(completed.round?.result, {
      kind: 'tie',
      completed: 2,
      cutoffTied: true,
      shortlist: [
        {
          rank: 1, movie: frozenMovies[0], counts: { watch: 1, maybe: 1, skip: 0, seen: 0 },
          details: [{ name: 'Host', vote: 'watch' }, { name: 'Host', vote: 'maybe' }],
        },
        {
          rank: 1, movie: frozenMovies[3], counts: { watch: 1, maybe: 1, skip: 0, seen: 0 },
          details: [{ name: 'Host', vote: 'maybe' }, { name: 'Host', vote: 'watch' }],
        },
        {
          rank: 1, movie: frozenMovies[6], counts: { watch: 1, maybe: 1, skip: 0, seen: 0 },
          details: [{ name: 'Host', vote: 'watch' }, { name: 'Host', vote: 'maybe' }],
        },
      ],
    })
    for (const [token, role] of [[frozenGuest, 'guest'], [frozenHost, 'host']]) {
      const reloaded = await fetch(frozenUrl, { headers: { Authorization: `Bearer ${token}` } })
      assert.equal(reloaded.status, 200)
      const snapshot: RoomSnapshot = await reloaded.json()
      assert.equal(snapshot.viewer?.role, role)
      assert.deepEqual(snapshot.round?.result, completed.round?.result)
    }
  } finally {
    await upgradedApp.close()
    await upgradedPool.end()
  }
})

async function restartApp(port = 0) {
  await app!.close()
  const { createApp } = await import('../src/app.js')
  app = await createApp({ pool: pool!, publicOrigin })
  await app.listen(port, '127.0.0.1')
  baseUrl = await app.getUrl()
}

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
    await restartApp(Number(new URL(baseUrl).port))
    await reconnected
    assert.equal((await room('GET', `/${created.code}`, token)).viewer?.id, created.viewer?.id)
  } finally {
    socket.disconnect()
  }
})

test('code lookup validates saved IDs and only echoes an exact match without admitting a guest', async () => {
  const host = newToken()
  const { code, joinCode, revision } = await room('POST', '', host)
  const lookup = (knownRoomCodes: unknown, key = newToken()) => fetch(`${baseUrl}/api/rooms/join-by-code`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ joinCode, nickname: 'Guest', knownRoomCodes }),
  })
  for (const invalid of [null, code, [1], [''], ['bad/id'], ['a'.repeat(65)], Array(65).fill(code)]) {
    const response = await lookup(invalid)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { code: 'INVALID_INPUT' })
  }
  assert.equal((await lookup([code], 'invalid')).status, 400)
  const response = await lookup([...Array.from({ length: 63 }, (_, i) => `room-${i}`), code])
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { resumeCode: code })
  const unchanged = await room('GET', `/${code}`, host)
  assert.equal(unchanged.revision, revision)
  assert.equal(unchanged.participants.length, 0)
  const guest = await room('POST', '/join-by-code', newToken(), { joinCode, nickname: 'Guest', knownRoomCodes: ['other'] })
  assert.equal(guest.viewer?.role, 'guest')
  assert.equal(guest.joinCode, undefined)
  const admin = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await admin.connect()
  try {
    await admin.query("UPDATE film_app.rooms SET expires_at = now() - interval '1 second' WHERE code = $1", [code])
  } finally { await admin.end() }
  const expired = await lookup([code])
  assert.equal(expired.status, 404)
  assert.deepEqual(await expired.json(), { code: 'ROOM_NOT_FOUND' })
})

test('link and code share one guest and allow fresh joins after leaving and removal', async context => {
  const original = globalThis.fetch
  context.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => original(new URL(url, baseUrl), options))
  const host = newToken()
  const { code, joinCode } = await room('POST', '', host)
  const first = await joinRoom(code, 'Anna')
  const token = readRoomToken(code)!
  const resumed = await joinRoomByCode(joinCode!, 'Other')
  assert.equal(resumed.participants.length, 1)
  assert.deepEqual(resumed, first)
  assert.equal(readRoomToken(code), token)
  await leaveRoom(code, token)
  forgetRoomToken(code)
  const second = await joinRoomByCode(joinCode!, 'Bela')
  assert.notEqual(second.viewer?.id, first.viewer?.id)
  const secondToken = readRoomToken(code)
  assert.deepEqual(await loadRoomInvite(code), second)
  assert.deepEqual(await joinRoom(code, 'Other'), second)
  assert.equal(readRoomToken(code), secondToken)
  await room('DELETE', `/${code}/participants/${second.viewer!.id}`, host, { revision: second.revision })
  const third = await joinRoomByCode(joinCode!, 'Clara')
  assert.notEqual(third.viewer?.id, second.viewer?.id)
  assert.equal(third.participants.length, 1)
  assert.equal(third.viewer?.nickname, 'Clara')
})

describe('pending guest admissions', () => {
  // Isolate these retries from the code validation suite's per-IP request budget.
  before(() => restartApp())

  test('lookupOnly never admits a guest or discloses an unsubmitted room ID', async () => {
    const host = newToken()
    const { code, joinCode, revision } = await room('POST', '', host)
    const lookup = (knownRoomCodes: string[], lookupOnly: unknown = true) => fetch(`${baseUrl}/api/rooms/join-by-code`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': newToken() },
      body: JSON.stringify({ nickname: 'Anna', joinCode, knownRoomCodes, lookupOnly }),
    })
    assert.equal((await lookup([code], 'true')).status, 400)
    assert.deepEqual(await (await lookup(['other'])).json(), { resumeCode: null })
    assert.deepEqual(await (await lookup([code])).json(), { resumeCode: code })
    assert.equal((await room('GET', '/' + code, host)).revision, revision)
  })

  for (const firstCode of [true, false]) {
    test('lost join across routes, starting with ' + (firstCode ? 'code' : 'link'), async context => {
      const host = newToken()
      const { code, joinCode } = await room('POST', '', host)
      const other = await room('POST', '', newToken())
      const original = globalThis.fetch
      let drop = true
      context.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
        const response = await original(new URL(url, baseUrl), options)
        if (drop && url.endsWith(firstCode ? '/join-by-code' : '/join') && response.ok) {
          drop = false
          await response.arrayBuffer()
          throw new Error('Lost after commit')
        }
        return response
      })
      const enter = (byCode: boolean, name: string) => byCode ? joinRoomByCode(joinCode!, name) : joinRoom(code, name)
      await assert.rejects(enter(firstCode, 'Anna'), { code: 'SERVICE_UNAVAILABLE' })
      const before = await room('GET', '/' + code, host)
      const unrelated = firstCode ? await joinRoom(other.code, 'Ben') : await joinRoomByCode(other.joinCode!, 'Ben')
      assert.equal(unrelated.code, other.code)
      assert.equal(unrelated.viewer?.nickname, 'Ben')
      const recovered = await enter(!firstCode, 'Changed')
      assert.equal(recovered.participants.length, 1)
      assert.equal(recovered.revision, before.revision)
      assert.equal(recovered.viewer?.id, before.participants[0].id)
      assert.equal(recovered.viewer?.nickname, 'Anna')
      assert.deepEqual(await enter(firstCode, 'Again'), recovered)
      await leaveRoom(code, readRoomToken(code)!)
      forgetRoomToken(code)
      const fresh = await enter(firstCode, 'New')
      assert.notEqual(fresh.viewer?.id, recovered.viewer?.id)
      assert.equal(fresh.viewer?.nickname, 'New')
    })
  }
})

test('a lost code join response can be recovered once and resumed via the guest link', async context => {
  const host = newToken()
  const { code, joinCode } = await room('POST', '', host)
  const original = globalThis.fetch
  let drop = true
  context.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const response = await original(new URL(url, baseUrl), options)
    if (drop && url.endsWith('/join-by-code') && response.ok) {
      drop = false
      await response.arrayBuffer()
      throw new Error('Lost the response after commit')
    }
    return response
  })
  await assert.rejects(joinRoomByCode(joinCode!, 'Anna'), { code: 'SERVICE_UNAVAILABLE' })
  assert.equal(readRoomToken(code), null)
  const retried = await joinRoomByCode(joinCode!, 'Other')
  assert.equal(retried.participants.length, 1)
  assert.equal(retried.viewer?.nickname, 'Anna')
  assert.deepEqual(await loadRoomInvite(code), retried)
})

test('returning guests can resume through both invite routes in full and started rooms', async context => {
  const original = globalThis.fetch
  context.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => original(new URL(url, baseUrl), options))
  const host = newToken()
  const { code, joinCode } = await room('POST', '', host)
  const path = `/${code}`
  await room('PATCH', `${path}/me`, host, { nickname: 'Host' })
  const first = await joinRoom(code, 'Anna')
  const token = readRoomToken(code)
  for (let i = 0; i < 8; i++) await room('POST', `${path}/join`, newToken(), { nickname: `Guest ${i}` })
  for (const stage of ['lobby', 'genres']) {
    const before = await room('GET', path, host)
    assert.equal(before.stage, stage)
    for (const current of [await joinRoomByCode(joinCode!, 'Other'), await joinRoom(code, 'Other')]) {
      assert.equal(current.participants.length, 10)
      assert.equal(current.revision, before.revision)
      assert.deepEqual(current.viewer, first.viewer)
      assert.equal(current.joinCode, undefined)
      assert.equal(readRoomToken(code), token)
    }
    if (stage === 'lobby') await room('POST', `${path}/start`, host)
  }
})

test('ten players on one network can finish a round across polling, WebSocket and reconnect', { timeout: 15_000 }, async () => {
  const { host, guests, path, roundId } = await prepareRound(9)
  const members = [host, ...guests.map(({ token }) => token)]
  const sockets = members.map((token, index) => connect(path.slice(1), token, false, index % 2 ? 'polling' : 'websocket'))
  try {
    await Promise.all(sockets.map(connected))
    const updates = Promise.all(sockets.map(change))
    await Promise.all(members.map(token => room('PUT', `${path}/preferences`, token, { ...hostPreference, roundId })))
    await updates

    const { round } = await room('GET', path, host)
    assert.equal(round?.movies.length, 10)
    const cast = (token: string, id: string) => room('PUT', `${path}/votes/${encodeURIComponent(id)}`, token, { vote: 'watch', roundId })
    await Promise.all(members.map(token => cast(token, round!.movies[0].id)))

    sockets[1].disconnect()
    await connected(sockets[1])
    assert.equal((await room('GET', path, members[1])).round?.voting?.nextMovieId, round!.movies[1].id)
    for (const { id } of round!.movies.slice(1)) await Promise.all(members.map(token => cast(token, id)))

    const results = await Promise.all(members.map(token => room('GET', path, token)))
    const result = results[0].round?.result
    assert.equal(result?.completed, 10)
    assert.equal(result.shortlist.length, 3)
    for (const snapshot of results) assert.deepEqual(snapshot.round?.result, result)
  } finally {
    for (const socket of sockets) socket.disconnect()
  }
})

test('ten live subscriptions need at most 90 extra reads for 100 sequential votes', { timeout: 30_000 }, async context => {
  const { host, guests, path, roundId } = await prepareRound(9)
  const members = [host, ...guests.map(({ token }) => token)]
  for (const member of members) await room('PUT', `${path}/preferences`, member, { ...hostPreference, roundId })
  const tokens = members.map(member => issuedTokens.get(member)!)
  const counts = await measureLiveRound(pool!, baseUrl, path.slice(1), roundId, tokens)
  context.diagnostic(JSON.stringify(counts))
  assert.equal(counts.votes, 100)
  assert(counts.extra <= 90)
})

test('group rounds skip incomplete cards and retain the frozen selection after repair', async () => {
  const owner = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  await owner.connect()
  try {
    await owner.query("UPDATE film_app.movie_metadata SET imdb_rating = NULL WHERE movie_id = 'complete-1'")
    const { host, guests: [guest], path, roundId } = await prepareRound(1)
    const preference = { genres: ['comedy'], familiarity: 'hidden', roundId }
    await room('PUT', `${path}/preferences`, host, preference)
    const snapshot = await room('PUT', `${path}/preferences`, guest.token, preference)
    const movies = snapshot.round!.movies
    assert.equal(movies.length, 10)
    assert(movies.every(movie => movie.id !== 'complete-1' && snapshot.round?.metadata?.[movie.id]?.imdbRating === 7.5))
    await owner.query("UPDATE film_app.movie_metadata SET imdb_rating = 7.5 WHERE movie_id = 'complete-1'")
    assert.deepEqual((await room('GET', path, guest.token)).round?.movies, movies)
  } finally { await owner.end() }
})

test('invalid runtime credentials fail before creating the application schema', async () => {
  const database = `migration_preflight_${randomUUID().replaceAll('-', '')}`
  const administrator = new Client({ connectionString: migrationEnvironment.MIGRATION_DATABASE_URL })
  const adminUrl = new URL(migrationEnvironment.MIGRATION_DATABASE_URL!)
  const wrongUrl = new URL(migrationEnvironment.DATABASE_URL!)
  adminUrl.pathname = `/${database}`
  wrongUrl.pathname = `/${database}`
  wrongUrl.password = newToken()
  await administrator.connect()
  try {
    await administrator.query(`CREATE DATABASE ${administrator.escapeIdentifier(database)}`)
    assert.throws(() => execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
      env: { ...migrationEnvironment, MIGRATION_DATABASE_URL: adminUrl.href, DATABASE_URL: wrongUrl.href },
      stdio: 'pipe',
    }), { status: 1 })
    const probe = new Client({ connectionString: adminUrl.href })
    await probe.connect()
    try {
      const { rows: [state] } = await probe.query("SELECT to_regnamespace('film_app') AS schema")
      assert.equal(state.schema, null)
    } finally {
      await probe.end()
    }
  } finally {
    await administrator.query(`DROP DATABASE IF EXISTS ${administrator.escapeIdentifier(database)}`)
    await administrator.end()
  }
})

function connect(code: string, token: string, reconnection = false, transport: 'websocket' | 'polling' = 'websocket') {
  return io(baseUrl, {
    transports: [transport], auth: { code, token: issuedTokens.get(token) ?? token },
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
