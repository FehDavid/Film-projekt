import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { withDatabaseClient, withTransaction } from '../src/database-transaction.js'
import { reserveMetadataLookup } from '../src/movie-metadata-fill.js'
import { processMovieSynopsis } from '../src/movie-synopsis.js'
import { Rooms } from '../src/rooms.js'

function fixture(query: (sql: string) => unknown = () => ({})) {
  const statements: string[] = []
  const releases: boolean[] = []
  const client = Object.assign(new EventEmitter(), {
    async query(sql: string) {
      statements.push(sql)
      return query(sql)
    },
    release(discard?: boolean) { releases.push(Boolean(discard)) },
  })
  const pool = { connect: async () => client } as unknown as Pool
  function checkRelease(discard: boolean) {
    assert.deepEqual(releases, [discard])
    assert.equal(client.listenerCount('error'), 0)
  }
  return { client, pool, statements, checkRelease }
}

test('a failed checkout never starts the operation', async () => {
  const failure = new Error('cannot connect')
  const pool = { connect: async () => { throw failure } } as unknown as Pool
  await assert.rejects(withDatabaseClient(pool, async () => assert.fail()), error => error === failure)
})

test('success commits once and explicit no-op rollback still returns the result', async () => {
  for (const rollback of [false, true]) {
    const { pool, statements, checkRelease } = fixture()
    const result = await withTransaction(pool, async (client, rollbackOnly) => {
      await client.query('work')
      if (rollback) rollbackOnly()
      return 42
    })
    assert.equal(result, 42)
    assert.deepEqual(statements, ['BEGIN', 'work', rollback ? 'ROLLBACK' : 'COMMIT'])
    checkRelease(false)
  }
})

test('an ordinary operation error rolls back and permits reuse', async () => {
  const primary = new Error('work')
  const { pool, statements, checkRelease } = fixture()
  await assert.rejects(withTransaction(pool, async () => { throw primary }), error => error === primary)
  assert.deepEqual(statements, ['BEGIN', 'ROLLBACK'])
  checkRelease(false)
})

for (const command of ['BEGIN', 'COMMIT', 'ROLLBACK']) {
  test(`a failed ${command} discards the client without replaying the operation`, async () => {
    const failure = new Error(command)
    const { pool, statements, checkRelease } = fixture(sql => {
      if (sql === command) throw failure
    })
    await assert.rejects(withTransaction(pool, async (db, rollbackOnly) => {
      await db.query('work')
      if (command === 'ROLLBACK') rollbackOnly()
    }), error => error === failure)
    assert.deepEqual(statements, command === 'BEGIN' ? ['BEGIN'] : ['BEGIN', 'work', command])
    checkRelease(true)
  })
}

test('a socket failure prevents commit even if the callback resolves', async () => {
  const lost = new Error('lost')
  const { pool, client, statements, checkRelease } = fixture()
  await assert.rejects(withTransaction(pool, async () => {
    client.emit('error', lost)
    client.emit('error', new Error('second event'))
  }), error => error === lost)
  assert.deepEqual(statements, ['BEGIN'])
  checkRelease(true)
})

test('a rollback reported by COMMIT cannot publish a room change', async () => {
  const { pool, statements, checkRelease } = fixture(sql => {
    if (sql === 'COMMIT') return { command: 'ROLLBACK' }
    return { rows: [{ code: 'room', stage: 'lobby', revision: 2, viewer: { id: 'host' }, round: null }] }
  })
  let notifications = 0
  const rooms = new Rooms(pool, 'http://127.0.0.1', () => { notifications++ }, {
    enqueue: async () => false, list: async () => ({}), wake: () => {},
  })
  await assert.rejects(rooms.rename('room', 'member', 'New name'), /rollback/i)
  assert.equal(notifications, 0)
  assert.equal(statements.filter(sql => sql === 'COMMIT').length, 1)
  assert.equal(statements.at(-1), 'COMMIT')
  checkRelease(true)
})

test('release failure does not hide the primary error or leak an error listener', async () => {
  const primary = new Error('original')
  const { pool, client } = fixture()
  const otherListener = () => {}
  client.on('error', otherListener)
  client.release = () => { throw new Error('release') }
  await assert.rejects(withDatabaseClient(pool, async () => { throw primary }), error => error === primary)
  assert.deepEqual(client.listeners('error'), [otherListener])
})

test('a checked-out metadata connection handles socket errors and is discarded', async () => {
  const lost = new Error('lost connection')
  let listeners = 0
  const { client, pool, checkRelease } = fixture(sql => {
    if (sql.includes('FOR UPDATE')) {
      listeners = client.listenerCount('error')
      client.emit('error', lost)
      throw lost
    }
  })
  await assert.rejects(reserveMetadataLookup(pool), error => error === lost)
  assert.equal(listeners, 1)
  checkRelease(true)
})

test('a failed metadata rollback discards the connection and preserves the work error', async () => {
  const primary = new Error('lookup failed')
  const { pool, checkRelease } = fixture(sql => {
    if (sql.includes('FOR UPDATE')) throw primary
    if (sql === 'ROLLBACK') throw new Error('rollback failed')
  })
  await assert.rejects(reserveMetadataLookup(pool), error => error === primary)
  checkRelease(true)
})

const config = { apiKey: 'test', model: 'test' }

test('connection loss interrupts the synopsis quota wait without issuing a provider request', async () => {
  const lost = new Error('lost during quota wait')
  let checks = 0
  const { client, pool, statements, checkRelease } = fixture(sql => {
    if (sql.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] }
    if (sql.includes('SELECT id, imdb_id')) return { rows: [{ id: 'a', synopsis_attempts: 0, retry_ms: 0 }] }
    if (sql.includes('pacific_clock') && ++checks === 2) {
      setImmediate(() => client.emit('error', lost))
      return { rows: [{ wait_ms: 1000 }] }
    }
    return { rows: [{ wait_ms: 0 }] }
  })
  let requests = 0
  const quota = { requestsPerMinute: 1, requestsPerDay: 10 }
  await assert.rejects(processMovieSynopsis(pool, { ...config, provider: 'gemini', quota }, new AbortController().signal,
    async () => { requests++; throw new Error() }), error => error === lost)
  assert.equal(checks, 2)
  assert.equal(requests, 0)
  assert(!statements.some(sql => sql.includes('UPDATE film_app.movie_catalog')))
  checkRelease(true)
})

for (const failure of ['reject', 'false'] as const) {
  test(`a synopsis unlock returning ${failure} is reported and the session is discarded`, async () => {
    const { pool, checkRelease } = fixture(sql => {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] }
      if (sql.includes('pg_advisory_unlock')) {
        if (failure === 'reject') throw new Error('unlock failed')
        return { rows: [{ unlocked: false }] }
      }
      return { rows: [{ wait_ms: 100 }] }
    })
    await assert.rejects(processMovieSynopsis(pool, config, new AbortController().signal), /unlock/i)
    checkRelease(true)
  })
}

test('a synopsis query error survives a second failure during unlock', async () => {
  const primary = new Error('gate lookup failed')
  const { pool, checkRelease } = fixture(sql => {
    if (sql.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] }
    if (sql.includes('pg_advisory_unlock')) throw new Error('unlock failed')
    throw primary
  })
  await assert.rejects(processMovieSynopsis(pool, config, new AbortController().signal), error => error === primary)
  checkRelease(true)
})
