import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Client } from 'pg'
import { databaseStartupError, makePool } from '../src/database.js'
import { RoomSessions } from '../src/room-sessions.js'
import { ErrorMonitor } from '../src/error-monitor.js'

test('reports the database startup phase and a known failure category', () => {
  const withCode = (code: string, message = '') => Object.assign(new Error(message), { code })
  const cases = [
    ['connect', withCode('SELF_SIGNED_CERT_IN_CHAIN'), 'tls reason=untrusted-ca'],
    ['connect', withCode('ERR_TLS_CERT_ALTNAME_INVALID'), 'tls reason=hostname'],
    ['connect', new Error('The server does not support SSL connections'), 'tls reason=unsupported'],
    ['connect', withCode('28P01'), 'authentication'],
    ['connect', withCode('XX000', '(ECIRCUITBREAKER) too many authentication failures'), 'pooler-block'],
    ['connect', withCode('ECONNREFUSED'), 'network'],
    ['schema', new Error('Connection terminated unexpectedly'), 'network'],
    ['connect', new Error('Connection terminated due to connection timeout'), 'timeout'],
    ['connect', new Error('wrapped', { cause: withCode('ENOTFOUND') }), 'network'],
    ['schema', withCode('42703'), 'schema'],
    ['schema', withCode('42501'), 'permissions'],
  ] as const

  for (const [phase, error, category] of cases) {
    assert.equal(databaseStartupError(phase, error).message,
      `Room database startup failed [phase=${phase} category=${category}].`)
  }
})

test('database startup diagnostics redact unrecognized errors and connection details', () => {
  const secret = 'postgresql://test:fake-password@example.test/postgres'
  const original = Object.assign(new Error(secret, { cause: new Error(secret) }), { code: secret })
  const diagnostic = databaseStartupError('connect', original)

  assert.equal(diagnostic.message, 'Room database startup failed [phase=connect category=unknown].')
  assert.equal(diagnostic.cause, undefined)
  assert.doesNotMatch(diagnostic.stack ?? diagnostic.message, /fake-password|example\.test/)
  assert.equal(databaseStartupError('connect', Object.assign(new Error(secret), {
    code: 'SELF_SIGNED_CERT_IN_CHAIN',
  }), true).message, 'Room database startup failed [phase=connect category=tls reason=untrusted-ca ca=configured].')
})

test('keeps the Supabase CA and strict verification when the URL selects direct TLS', async () => {
  const url = new URL('postgresql://test@example.test/postgres?sslnegotiation=direct')
  url.searchParams.set('sslrootcert', 'server/prod-ca-2021.crt')
  const pool = makePool(url.href)
  try {
    const client = new Client(pool.options)
    assert.deepEqual(client.ssl, { rejectUnauthorized: true, ca: readFileSync('server/prod-ca-2021.crt', 'utf8') })
    assert.equal(pool.options.sslnegotiation, 'direct')
  } finally {
    await pool.end()
  }
})

test('uses the bundled CA for a Render Supabase pooler URL without a configured CA', async () => {
  const pool = makePool('postgresql://test@aws-example.pooler.supabase.com:5432/postgres', 'DATABASE_URL', {
    useBundledSupabaseCa: true,
  })
  try {
    const client = new Client(pool.options)
    assert.deepEqual(client.ssl, { rejectUnauthorized: true, ca: readFileSync('server/prod-ca-2021.crt', 'utf8') })
  } finally {
    await pool.end()
  }
})

test('issues repeatable server tokens for idempotent requests, separated by room and operation', () => {
  const secret = 'ab'.repeat(32)
  const key = 'ef'.repeat(32)
  const sessions = new RoomSessions(secret, true)
  const token = sessions.issue('create', key)
  assert.match(token, /^[a-f0-9]{64}$/)
  assert.notEqual(token, key)
  assert.equal(new RoomSessions(secret, true).issue('create', key), token)
  assert.notEqual(sessions.issue('join:a', key), sessions.issue('join:b', key))
  assert.notEqual(sessions.issue('join:a', key), token)
  assert.throws(() => sessions.issue('create', 'invalid'))
  assert.throws(() => new RoomSessions(undefined, true), /ROOM_SESSION_SECRET/)
})

test('reports recurring failures with a redacted, rate-limited alert', async () => {
  const logs: object[] = []
  const alerts: object[] = []
  let now = 1_000
  const monitor = new ErrorMonitor({ now: () => now, log: event => logs.push(event),
    notify: async event => { alerts.push(event) } })
  for (let i = 0; i < 4; i++) monitor.report('database')
  monitor.report('socket')
  await Promise.resolve()
  assert.equal(alerts.length, 1)
  const [alert] = alerts
  assert.deepEqual(alert, { event: 'service_alert', category: 'database', failures: 3, timestamp: new Date(now).toISOString() })
  assert.equal(logs.length, 5)
  now += 5 * 60_000
  for (let i = 0; i < 3; i++) monitor.report('database')
  await Promise.resolve()
  assert.equal(alerts.length, 2)
})

test('alerts after consecutive overdue retention checks and resets after recovery', () => {
  const alerts: object[] = []
  let now = 0
  const monitor = new ErrorMonitor({ now: () => now, log: event => alerts.push(event) })
  const observe = (backlog: boolean) => {
    now += 60_000
    monitor.reportRetentionBacklog(backlog)
  }
  observe(true)
  observe(false)
  observe(true)
  observe(true)
  assert.deepEqual(alerts, [])
  observe(true)
  assert.deepEqual(alerts, [{ event: 'service_alert', category: 'retention', failures: 3, timestamp: new Date(now).toISOString() }])
  observe(true)
  assert.equal(alerts.length, 1)
})
