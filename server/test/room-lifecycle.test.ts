import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import type { Preference } from '../../src/catalog.js'
import { Rooms } from '../src/rooms.js'
import { stopTestPostgres } from './stop-test-postgres.js'

const newHash = () => randomBytes(32).toString('hex')
const preference: Preference = { genres: ['horror'], familiarity: 'any' }
const disconnectedRooms = new Set<string>()
const disconnectedMembers = new Set<string>()
let cluster: EmbeddedPostgres | undefined
let workingDir: string
let pool: Pool | undefined
let admin: Pool
let rooms: Rooms

before(async () => {
  workingDir = await mkdtemp(join(tmpdir(), 'film-lifecycle-'))
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => {
        if (address && typeof address !== 'string') resolve(address.port)
        else reject(new Error('Cannot allocate a loopback port'))
      })
    })
  })
  const password = newHash()
  const migrationUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const runtimeUrl = `postgresql://film_app_runtime:${newHash()}@127.0.0.1:${port}/postgres`
  cluster = new EmbeddedPostgres({
    databaseDir: join(workingDir, 'data'), password, port,
    persistent: false, autoRehydrateSymlinks: true, initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'],
    onLog: () => {},
  })
  await cluster.initialise()
  await cluster.start()
  execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
    env: { ...process.env, MIGRATION_DATABASE_URL: migrationUrl, DATABASE_URL: runtimeUrl, DATABASE_SSL_CA: '' },
  })
  admin = new Pool({ connectionString: migrationUrl })
  pool = new Pool({ connectionString: runtimeUrl })
  rooms = new Rooms(pool, 'http://127.0.0.1:5173', () => {}, {
    enqueue: async () => {}, list: async () => ({}), wake: () => {},
  }, { disconnectRoom: code => disconnectedRooms.add(code), disconnectMember: (_, hash) => disconnectedMembers.add(hash) })
})

after(async () => {
  await pool?.end()
  await admin?.end()
  await stopTestPostgres(cluster, workingDir)
})

async function group(guestCount = 1) {
  const host = newHash()
  const { code } = await rooms.create(host)
  await rooms.rename(code, host, 'Host')
  const guests = Array.from({ length: guestCount }, newHash)
  for (const [index, guest] of guests.entries()) await rooms.join(code, guest, `Guest ${index}`)
  const { roundId } = await rooms.start(code, host, null)
  assert(roundId)
  return { code, host, guests, roundId }
}

test('presence expires unfinished participants after the grace window and retains a viable round', async () => {
  const { code, host, guests: [remains, departs], roundId } = await group(2)
  await rooms.submitPreference(code, host, roundId, preference)
  await rooms.submitPreference(code, remains, roundId, preference)
  await rooms.touchPresence(code, departs)
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '4 minutes' WHERE token_hash = $1`, [departs])
  await rooms.maintain()
  assert.equal((await rooms.get(code, host)).stage, 'genres')

  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [departs])
  await rooms.maintain()
  const snapshot = await rooms.get(code, host)
  assert.equal(snapshot.stage, 'movies')
  assert.equal(snapshot.round?.voting?.total, 2)
  assert.equal(snapshot.participants.length, 2)
  assert(disconnectedMembers.has(departs))
  await assert.rejects(rooms.get(code, departs), { code: 'AUTH_REQUIRED' })

  await rooms.touchPresence(code, host)
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [host])
  await rooms.maintain()
  assert.equal((await rooms.get(code, remains)).stage, 'closed')
  assert(disconnectedMembers.has(host))
})

test('leaving a two-player round and closing a round stop new submissions', async () => {
  const { code, host, guests: [guest], roundId } = await group()
  await assert.rejects(rooms.closeRound(code, guest, roundId), { code: 'HOST_ONLY' })
  await assert.rejects(rooms.closeRound(code, host, randomUUID()), { code: 'ROOM_CHANGED' })
  await rooms.leave(code, guest)
  assert(disconnectedMembers.has(guest))
  assert.equal((await rooms.get(code, host)).stage, 'closed')
  await assert.rejects(rooms.submitPreference(code, host, roundId, preference), { code: 'PREFERENCES_LOCKED' })
  await assert.rejects(rooms.join(code, guest, 'Again'), { code: 'AUTH_REQUIRED' })
  const restarted = await rooms.restart(code, host, roundId)
  assert.equal(restarted.stage, 'lobby')
  await rooms.join(code, newHash(), 'New guest')
  const lobby = await rooms.get(code, host)
  const next = await rooms.start(code, host, { revision: lobby.revision })
  assert(next.roundId)
  assert.equal((await rooms.closeRound(code, host, next.roundId)).stage, 'closed')
})

test('completed ballots and results survive presence expiration and deliberate departure', async () => {
  const { code, host, guests: [guest], roundId } = await group()
  await rooms.submitPreference(code, host, roundId, preference)
  const { round } = await rooms.submitPreference(code, guest, roundId, preference)
  assert(round)
  for (const movie of round.movies) {
    await Promise.all([host, guest].map(hash => rooms.submitVote(code, hash, roundId, movie.id, 'watch')))
  }
  const result = (await rooms.get(code, host)).round?.result
  assert(result)
  await rooms.touchPresence(code, guest)
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [guest])
  await rooms.maintain()
  assert.deepEqual((await rooms.get(code, guest)).round?.result, result)
  await rooms.leave(code, guest)
  assert.deepEqual((await rooms.closeRound(code, host, roundId)).round?.result, result)
})

test('room expiry blocks access before cleanup and purges room and solo snapshots', async () => {
  const { code, host, guests: [guest], roundId } = await group()
  await rooms.submitPreference(code, host, roundId, preference)
  const { round } = await rooms.submitPreference(code, guest, roundId, preference)
  assert(round)
  await rooms.submitVote(code, host, roundId, round.movies[0].id, 'watch')
  const { rows: [before] } = await admin.query('SELECT expires_at FROM film_app.rooms WHERE code = $1', [code])
  await rooms.touchPresence(code, host)
  await rooms.get(code, host)
  const { rows: [after] } = await admin.query('SELECT expires_at FROM film_app.rooms WHERE code = $1', [code])
  assert.deepEqual(after, before)

  const soloId = randomUUID()
  await rooms.startSoloRound(soloId, preference)
  await admin.query(`UPDATE film_app.solo_movie_rounds SET expires_at = now() - interval '1 second' WHERE request_id = $1`, [soloId])
  await admin.query(`UPDATE film_app.rooms SET expires_at = now() - interval '1 second' WHERE code = $1`, [code])
  await assert.rejects(rooms.get(code, host), { code: 'ROOM_NOT_FOUND' })
  await assert.rejects(rooms.touchPresence(code, host), { code: 'ROOM_NOT_FOUND' })
  await rooms.maintain()
  assert(disconnectedRooms.has(code))
  assert.equal((await admin.query('SELECT 1 FROM film_app.rounds WHERE id = $1', [roundId])).rowCount, 0)
  assert.equal((await admin.query('SELECT 1 FROM film_app.solo_movie_rounds WHERE request_id = $1', [soloId])).rowCount, 0)

  const deletable = await group()
  await assert.rejects(rooms.deleteRoom(deletable.code, deletable.guests[0]), { code: 'HOST_ONLY' })
  await rooms.deleteRoom(deletable.code, deletable.host)
  assert(disconnectedRooms.has(deletable.code))
  await assert.rejects(rooms.get(deletable.code, deletable.host), { code: 'ROOM_NOT_FOUND' })
})
