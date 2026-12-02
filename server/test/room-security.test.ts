import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RoomSessions } from '../src/room-sessions.js'
import { ErrorMonitor } from '../src/error-monitor.js'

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
