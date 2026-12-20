import { seedCatalog } from './complete-catalog.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import type { Preference } from '../../src/catalog.js'
import { RoomError } from '../src/room-input.js'
import { ErrorMonitor } from '../src/error-monitor.js'
import { withTransaction } from '../src/database-transaction.js'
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
let metadataWakes = 0
let metadataWorkQueued = true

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
  await admin.query(seedCatalog)
  pool = new Pool({ connectionString: runtimeUrl })
  rooms = new Rooms(pool, 'http://127.0.0.1:5173', () => {}, {
    enqueue: async () => metadataWorkQueued, list: async () => ({}), wake: () => { metadataWakes++ },
  }, { disconnectRoom: code => disconnectedRooms.add(code), disconnectMember: (_, hash) => disconnectedMembers.add(hash) })
})

after(async () => {
  await pool?.end()
  await admin?.end()
  await stopTestPostgres(cluster, workingDir)
})

test('a terminated backend during a query releases the session and the next room request succeeds', async () => {
  const isolated = new Pool({ connectionString: pool!.options.connectionString, max: 1 })
  try {
    await assert.rejects(withTransaction(isolated, async db => {
      const { rows: [{ pid }] } = await db.query('SELECT pg_backend_pid() AS pid')
      await Promise.all([db.query('SELECT pg_sleep(5)'), admin.query('SELECT pg_terminate_backend($1)', [pid])])
    }), /terminat|connection/i)
    assert.equal(isolated.totalCount, 0)
    const service = new Rooms(isolated, 'http://127.0.0.1:5173', () => {}, {
      enqueue: async () => false, list: async () => ({}), wake: () => {},
    })
    assert.equal((await service.create(newHash())).viewer?.role, 'host')
    assert.equal(isolated.idleCount, 1)
    assert.equal(isolated.waitingCount, 0)
  } finally { await isolated.end() }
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

test('charges admission only when inserting a new member', async () => {
  const host = newHash()
  const { code } = await rooms.create(host)
  const guest = newHash()
  const rejectAdmission = () => { throw new RoomError('RATE_LIMITED') }

  await assert.rejects(rooms.join(code, guest, 'Guest', rejectAdmission), { code: 'RATE_LIMITED' })
  assert.deepEqual((await rooms.get(code, host)).participants, [])
  const admitted = await rooms.join(code, guest, 'Guest')
  assert.equal((await rooms.join(code, guest, 'Guest', rejectAdmission)).viewer?.id, admitted.viewer?.id)
  await assert.rejects(rooms.join('missing', guest, 'Guest', rejectAdmission), { code: 'ROOM_NOT_FOUND' })

  await rooms.rename(code, host, 'Host')
  await rooms.start(code, host, null)
  await assert.rejects(rooms.join(code, newHash(), 'Guest', rejectAdmission), { code: 'ROOM_STARTED' })
})

test('lobby removal frees the last guest seat without touching other rooms or banning a new join', async () => {
  const host = newHash()
  const { code } = await rooms.create(host)
  await rooms.rename(code, host, 'Host')
  const guest = newHash()
  const lobby = await rooms.join(code, guest, 'Guest')
  const other = await rooms.create(newHash())
  const elsewhere = await rooms.join(other.code, newHash(), 'Guest')
  const target = lobby.viewer!.id
  await assert.rejects(rooms.removeLobbyParticipant(code, host, lobby.revision, elsewhere.viewer!.id),
    { code: 'PARTICIPANT_NOT_REMOVABLE' })
  const updated = await rooms.removeLobbyParticipant(code, host, lobby.revision, target)
  assert.equal(updated.stage, 'lobby')
  assert.equal(updated.participants.length, 1)
  assert(disconnectedMembers.has(guest))
  await assert.rejects(rooms.start(code, host, { revision: updated.revision }), { code: 'NOT_ENOUGH_PARTICIPANTS' })
  const rejoined = await rooms.join(code, newHash(), 'Guest')
  assert.notEqual(rejoined.viewer!.id, target)
  assert.equal(rejoined.participants.length, 2)
  await assert.rejects(rooms.removeLobbyParticipant(code, host, rejoined.revision, target),
    { code: 'PARTICIPANT_NOT_REMOVABLE' })
})

test('restarting a room avoids exactly the last five lists, including abandoned ballots', async () => {
  const { code, host, guests: [guest], roundId: first } = await group()
  let roundId = first
  const lists: string[][] = []
  for (let i = 0; i < 7; i++) {
    if (i) {
      const lobby = await rooms.restart(code, host, roundId)
      const next = await rooms.start(code, host, { revision: lobby.revision })
      assert(next.roundId)
      roundId = next.roundId
    }
    await rooms.submitPreference(code, host, roundId, preference)
    const { round } = await rooms.submitPreference(code, guest, roundId, preference)
    assert(round)
    const ids = round.movies.map(movie => movie.id)
    assert.equal(new Set(ids).size, 10)
    const recent = new Set(lists.slice(-5).flat())
    assert(ids.every(id => !recent.has(id)))
    lists.push(ids)
  }
  // The fixture has exactly 60 titles. Only the first list is available again.
  assert.deepEqual(new Set(lists[6]), new Set(lists[0]))
})

async function expirePresence(...hashes: string[]) {
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes'
    WHERE token_hash = ANY($1::text[])`, [hashes])
}

// Arrange fixtures in the order a new maintenance worker will visit them.
async function orderedGroups(count: number) {
  const groups = new Map<string, Awaited<ReturnType<typeof group>>>()
  for (let i = 0; i < count; i++) {
    const created = await group(2)
    groups.set(created.code, created)
  }
  const { rows } = await admin.query<{ code: string }>(
    'SELECT code FROM film_app.rooms WHERE code = ANY($1::text[]) ORDER BY id', [[...groups.keys()]])
  return rows.map(({ code }) => groups.get(code)!)
}

test('a failed metadata enqueue rolls back only its room and retries without duplicate notifications', async () => {
  const healthy = await group()
  const broken = await group(2)
  await rooms.submitPreference(broken.code, broken.host, broken.roundId, preference)
  const before = await rooms.submitPreference(broken.code, broken.guests[0], broken.roundId, preference)
  await expirePresence(healthy.guests[0], broken.guests[1])
  const { rows: [{ id }] } = await admin.query('SELECT id FROM film_app.rooms WHERE code = $1', [broken.code])
  const logs: object[] = []
  const monitor = new ErrorMonitor({ now: () => 0, log: entry => logs.push(entry) })
  const changes: string[] = [], disconnected: string[] = []
  let fail = true, wakes = 0
  const service = new Rooms(pool!, 'http://127.0.0.1:5173', code => changes.push(code), {
    enqueue: async () => {
      if (fail) throw new Error(`queue failed for ${broken.code} ${broken.guests[1]}`)
      return true
    },
    list: async () => ({}), wake: () => { wakes++ },
  }, { disconnectMember: (_, hash) => disconnected.push(hash) })

  const outcome = await service.maintain(monitor)
  assert.equal((await rooms.get(healthy.code, healthy.host)).stage, 'closed')
  assert.equal(outcome, false)
  assert.deepEqual(await rooms.get(broken.code, broken.guests[0]), before)
  assert.deepEqual(changes, [healthy.code])
  assert.deepEqual(disconnected, [healthy.guests[0]])
  assert.equal(wakes, 0)
  assert.equal(logs.length, 1)
  assert.deepEqual(logs[0], {
    event: 'service_error', category: 'lifecycle', roomId: id, timestamp: new Date(0).toISOString(),
  })

  fail = false
  assert.equal(await service.maintain(monitor), false)
  const recovered = await rooms.get(broken.code, broken.host)
  assert.equal(recovered.stage, 'movies')
  assert.equal(recovered.revision, before.revision + 1)
  assert.deepEqual(changes, [healthy.code, broken.code])
  assert.deepEqual(disconnected, [healthy.guests[0], broken.guests[1]])
  assert.equal(wakes, 1)
})

test('a locked room is deferred while another room closes immediately', async () => {
  const busy = await group(), free = await group()
  await expirePresence(busy.guests[0], free.guests[0])
  const lock = await admin.connect()
  try {
    await lock.query('BEGIN')
    await lock.query('SELECT id FROM film_app.rooms WHERE code = $1 FOR UPDATE', [busy.code])
    await rooms.maintain()
    assert.equal((await rooms.get(free.code, free.host)).stage, 'closed')
    assert.equal((await rooms.get(busy.code, busy.host)).stage, 'genres')
    assert(!disconnectedMembers.has(busy.guests[0]))
  } finally {
    await lock.query('ROLLBACK')
    lock.release()
  }
  await rooms.maintain()
  assert.equal((await rooms.get(busy.code, busy.host)).stage, 'closed')
})

test('presence rotates past 25 persistently failing rooms and limits each pass to 25 attempts', async () => {
  const groups = await orderedGroups(26)
  for (const group of groups.slice(0, 25)) {
    await rooms.submitPreference(group.code, group.host, group.roundId, preference)
    await rooms.submitPreference(group.code, group.guests[0], group.roundId, preference)
  }
  await expirePresence(...groups.map(group => group.guests[1]))
  const changes: string[] = []
  let failures = 0
  const monitor = new ErrorMonitor({ log: () => {}, notify: async () => {} })
  const service = new Rooms(pool!, 'http://127.0.0.1:5173', code => changes.push(code), {
    enqueue: async () => { failures++; throw new Error('queue unavailable') },
    list: async () => ({}), wake: () => {},
  })
  await service.maintain(monitor)
  assert.equal(failures, 25)
  assert.deepEqual(changes, [])
  await service.maintain(monitor)
  assert.equal(failures, 49)
  assert.deepEqual(changes, [groups[25].code])
  await rooms.maintain()
  const { rowCount } = await admin.query(
    'SELECT 1 FROM film_app.participants WHERE token_hash = ANY($1::text[]) AND left_at IS NULL',
    [groups.map(group => group.guests[1])])
  assert.equal(rowCount, 0)
})

test('maintenance rechecks restarted and completed rounds after candidate selection', async () => {
  const [first, next, voting] = await orderedGroups(3)
  await rooms.submitPreference(first.code, first.host, first.roundId, preference)
  await rooms.submitPreference(first.code, first.guests[0], first.roundId, preference)
  for (const hash of [voting.host, ...voting.guests]) {
    await rooms.submitPreference(voting.code, hash, voting.roundId, preference)
  }
  const { round } = await rooms.get(voting.code, voting.host)
  assert(round)
  for (const hash of [voting.host, ...voting.guests]) {
    for (const movie of round.movies) {
      if (hash === voting.host && movie === round.movies.at(-1)) continue
      await rooms.submitVote(voting.code, hash, voting.roundId, movie.id, 'watch')
    }
  }
  await expirePresence(first.guests[1], next.guests[1], voting.host)
  let restarted: string | null = null
  let finalRevision = 0
  const service = new Rooms(pool!, 'http://127.0.0.1:5173', () => {}, {
    enqueue: async () => {
      // Fail promptly if the first transaction still holds the other room's lock.
      await admin.query('SELECT id FROM film_app.rooms WHERE code = $1 FOR UPDATE NOWAIT', [next.code])
      const lobby = await rooms.restart(next.code, next.host, next.roundId)
      restarted = (await rooms.start(next.code, next.host, { revision: lobby.revision })).roundId
      await expirePresence(next.guests[1])
      const saved = await rooms.submitVote(voting.code, voting.host, voting.roundId, round.movies.at(-1)!.id, 'watch')
      finalRevision = saved.revision
      return false
    },
    list: async () => ({}), wake: () => {},
  })
  await service.maintain()
  assert(restarted && restarted !== next.roundId)
  const current = await rooms.get(next.code, next.host)
  assert.equal(current.roundId, restarted)
  assert.equal(current.participants.length, 3)
  const finished = await rooms.get(voting.code, voting.host)
  assert.equal(finished.round?.result?.completed, 3)
  assert.equal(finished.revision, finalRevision)
  await service.maintain()
  assert.equal((await rooms.get(next.code, next.host)).participants.length, 2)
})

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

test('a round gives members a five-minute grace period before their first heartbeat', async () => {
  const { code, host, guests: [guest] } = await group()
  const { rows: [presence] } = await admin.query(
    `SELECT last_seen_at >= round.created_at AS initialized
     FROM film_app.participants AS member
     JOIN film_app.rounds AS round ON round.room_id = member.room_id
     WHERE member.token_hash = $1`, [guest],
  )
  assert.equal(presence.initialized, true)

  await rooms.maintain()
  assert.equal((await rooms.get(code, host)).stage, 'genres')
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [guest])
  await rooms.maintain()
  assert.equal((await rooms.get(code, host)).stage, 'closed')
  await assert.rejects(rooms.get(code, guest), { code: 'AUTH_REQUIRED' })
})

test('a heartbeat refreshes its participant without waiting for another room write', async () => {
  const { code, host, guests: [guest] } = await group()
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [guest])
  const other = await admin.connect()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await other.query('BEGIN')
    await other.query('SELECT id FROM film_app.rooms WHERE code = $1 FOR UPDATE', [code])
    await Promise.race([
      rooms.touchPresence(code, guest),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Heartbeat waited for the room lock')), 1_000) }),
    ])
  } finally {
    clearTimeout(timer)
    await other.query('ROLLBACK')
    other.release()
  }
  await rooms.maintain()
  assert.equal((await rooms.get(code, host)).stage, 'genres')
})

test('maintenance keeps an unfinished member whose heartbeat commits during cleanup', async () => {
  const { code, host, guests: [guest] } = await group()
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [guest])
  const heartbeat = await admin.connect()
  let committed = false
  let maintenance: ReturnType<Rooms['maintain']> | undefined
  let maintenanceFinished = false
  try {
    await heartbeat.query('BEGIN')
    await heartbeat.query('UPDATE film_app.participants SET last_seen_at = now() WHERE token_hash = $1', [guest])
    const { rows: [{ pid }] } = await heartbeat.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
    maintenance = rooms.maintain().finally(() => { maintenanceFinished = true })
    void maintenance.catch(() => {})

    const deadline = performance.now() + 5_000
    while (!maintenanceFinished) {
      const { rows: [waiting] } = await admin.query(
        'SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid)) LIMIT 1', [pid],
      )
      if (waiting) break
      assert(performance.now() < deadline, 'Maintenance did not reach the participant')
      await delay(10)
    }
    await heartbeat.query('COMMIT')
    committed = true
  } finally {
    if (!committed) await heartbeat.query('ROLLBACK')
    heartbeat.release()
    await maintenance
  }
  assert.equal((await rooms.get(code, host)).stage, 'genres')
  assert.equal((await rooms.get(code, guest)).viewer?.role, 'guest')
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

test('a guest can leave after voting while the host finishes a two-player round', async () => {
  const { code, host, guests: [guest], roundId } = await group()
  await rooms.submitPreference(code, host, roundId, preference)
  const { round } = await rooms.submitPreference(code, guest, roundId, preference)
  assert(round)

  for (const movie of round.movies) await rooms.submitVote(code, guest, roundId, movie.id, 'watch')
  await expirePresence(guest)
  await rooms.maintain()
  assert.equal((await rooms.get(code, guest)).round?.voting?.completed, 1)
  await rooms.leave(code, guest)

  const remaining = await rooms.get(code, host)
  assert.equal(remaining.stage, 'movies')
  assert.deepEqual(remaining.round?.voting, { nextMovieId: round.movies[0].id, completed: 1, total: 2 })
  assert.equal(remaining.participants.length, 1)
  await assert.rejects(rooms.get(code, guest), { code: 'AUTH_REQUIRED' })
  for (const movie of round.movies) await rooms.submitVote(code, host, roundId, movie.id, 'watch')
  assert.equal((await rooms.get(code, host)).round?.result?.completed, 2)
})

test('round mutations wake the metadata worker only when they queue work', async () => {
  const { code, host, guests, roundId } = await group(2)
  const before = metadataWakes
  for (const member of [host, ...guests]) await rooms.submitPreference(code, member, roundId, preference)
  assert.equal(metadataWakes, before + 1)

  const guest = (await rooms.get(code, guests[0])).viewer
  assert(guest)
  await rooms.removeRoundParticipant(code, host, roundId, guest.id)
  assert.equal(metadataWakes, before + 1)

  metadataWorkQueued = false
  try {
    const cached = await group()
    await rooms.submitPreference(cached.code, cached.host, cached.roundId, preference)
    const snapshot = await rooms.submitPreference(cached.code, cached.guests[0], cached.roundId, preference)
    assert.equal(snapshot.stage, 'movies')
    assert.equal(metadataWakes, before + 1)
  } finally {
    metadataWorkQueued = true
  }
})

test('a short code collision retries without replacing the existing invite', async () => {
  const first = await rooms.create(newHash())
  const second = await rooms.create(newHash())
  assert(first.joinCode && second.joinCode)
  await admin.query('UPDATE film_app.rooms SET join_code = NULL WHERE code = $1', [second.code])
  const codes = [first.joinCode, second.joinCode]
  const service = new Rooms(pool!, 'http://127.0.0.1:5173', () => {}, {
    enqueue: async () => false, list: async () => ({}), wake: () => {},
  }, {}, () => codes.shift()!)
  const created = await service.create(newHash())
  assert.equal(created.joinCode, second.joinCode)
  assert.equal(await rooms.resolveJoinCode(first.joinCode), first.code)
  assert.equal(await rooms.resolveJoinCode(second.joinCode), created.code)
  assert.equal((await rooms.get(second.code, null)).code, second.code)
})

test('room expiry blocks access before cleanup and purges room and solo snapshots', async () => {
  const { code, host, guests: [guest], roundId } = await group()
  await rooms.submitPreference(code, host, roundId, preference)
  const { round } = await rooms.submitPreference(code, guest, roundId, preference)
  assert(round)
  await rooms.submitVote(code, host, roundId, round.movies[0].id, 'watch')
  const { rows: [before] } = await admin.query('SELECT expires_at FROM film_app.rooms WHERE code = $1', [code])
  await rooms.touchPresence(code, host)
  const { joinCode } = await rooms.get(code, host)
  assert(joinCode)
  const { rows: [after] } = await admin.query('SELECT expires_at FROM film_app.rooms WHERE code = $1', [code])
  assert.deepEqual(after, before)

  const soloId = randomUUID()
  await rooms.startSoloRound(soloId, preference)
  await admin.query(`UPDATE film_app.solo_movie_rounds SET expires_at = now() - interval '1 second' WHERE request_id = $1`, [soloId])
  await admin.query(`UPDATE film_app.rooms SET expires_at = now() - interval '1 second' WHERE code = $1`, [code])
  await assert.rejects(rooms.get(code, host), { code: 'ROOM_NOT_FOUND' })
  await assert.rejects(rooms.resolveJoinCode(joinCode), { code: 'ROOM_NOT_FOUND' })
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

test('maintenance drains several batches and reports remaining overdue records', async () => {
  const prefix = randomUUID()
  const soloIds = Array.from({ length: 126 }, () => randomUUID())
  await admin.query(`INSERT INTO film_app.rooms (code, expires_at)
    SELECT $1 || number, now() - interval '10 minutes' FROM generate_series(1, 126) AS number`, [prefix])
  await admin.query(`INSERT INTO film_app.solo_movie_rounds (request_id, selection, expires_at)
    SELECT id, '{}'::jsonb, now() - interval '10 minutes' FROM unnest($1::uuid[]) AS fixture(id)`, [soloIds])

  const { code, host, guests: [guest] } = await group()
  await admin.query(`UPDATE film_app.participants SET last_seen_at = now() - interval '6 minutes' WHERE token_hash = $1`, [guest])
  assert.equal(await rooms.maintain(), true)
  assert.equal((await rooms.get(code, host)).stage, 'closed')
  assert.equal((await admin.query('SELECT 1 FROM film_app.rooms WHERE code LIKE $1', [`${prefix}%`])).rowCount, 1)
  assert.equal((await admin.query('SELECT 1 FROM film_app.solo_movie_rounds WHERE request_id = ANY($1::uuid[])', [soloIds])).rowCount, 1)
  assert.equal(await rooms.maintain(), false)
})

test('maintenance purges archived rounds after 24 hours and preserves the active ballot', async () => {
  const { code, host, guests: [guest], roundId: archived } = await group()
  await rooms.submitPreference(code, host, archived, preference)
  const { round: oldRound } = await rooms.submitPreference(code, guest, archived, preference)
  assert(oldRound)
  await rooms.submitVote(code, host, archived, oldRound.movies[0].id, 'watch')
  let lobby = await rooms.restart(code, host, archived)
  const { roundId: recent } = await rooms.start(code, host, { revision: lobby.revision })
  assert(recent)
  lobby = await rooms.restart(code, host, recent)
  const { roundId: active } = await rooms.start(code, host, { revision: lobby.revision })
  assert(active)
  await rooms.submitPreference(code, host, active, preference)
  const { round } = await rooms.submitPreference(code, guest, active, preference)
  assert(round)
  const ballot = await rooms.submitVote(code, host, active, round.movies[0].id, 'watch')

  await admin.query(`UPDATE film_app.rounds SET superseded_at = now() - interval '24 hours 1 minute' WHERE id = $1`, [archived])
  assert.equal(await rooms.maintain(), false)
  const { rows } = await admin.query('SELECT id FROM film_app.rounds WHERE id = ANY($1::uuid[])', [[archived, recent, active]])
  assert.deepEqual(new Set(rows.map(({ id }) => id)), new Set([recent, active]))
  assert.deepEqual((await rooms.get(code, host)).round?.voting, ballot.round?.voting)
})

test('archived round pruning preserves stale start protection in the lobby', async () => {
  const { code, host, roundId } = await group()
  const lobby = await rooms.restart(code, host, roundId)
  await admin.query(`UPDATE film_app.rounds SET superseded_at = now() - interval '25 hours' WHERE id = $1`, [roundId])
  await rooms.maintain()
  assert.equal((await admin.query('SELECT 1 FROM film_app.rounds WHERE id = $1', [roundId])).rowCount, 0)
  await assert.rejects(rooms.start(code, host, null), { code: 'ROOM_CHANGED' })
  assert((await rooms.start(code, host, { revision: lobby.revision })).roundId)
})
