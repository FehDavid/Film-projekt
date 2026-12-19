import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { Pool, PoolClient } from 'pg'
import { io } from 'socket.io-client'
import type { RoomSnapshot } from '../../shared/rooms.js'
import { submitRoomVote } from '../../src/room-api.js'
import { subscribeRoomUpdates } from '../../src/room-updates.js'

function subscribe(origin: string, code: string, token: string) {
  const socket = io(origin, { auth: { code, token }, transports: ['websocket'], autoConnect: false, reconnection: false })
  const state = { snapshot: undefined as RoomSnapshot | undefined, saving: false, events: [] as number[] }
  socket.on('room:changed', ({ revision }) => state.events.push(revision))
  const subscription = subscribeRoomUpdates(code, token, {
    getRevision: () => state.snapshot?.revision ?? -1,
    isSaving: () => state.saving,
    onSnapshot: snapshot => { state.snapshot = snapshot },
    onTerminal: error => assert.fail(error),
    onHttpUnavailable: () => {},
    onLiveUnavailable: () => {},
  }, async () => socket)
  return { state, token, subscription }
}

// Run serially in an isolated process. Only relative browser API requests go to the local test server.
export async function measureLiveRound(pool: Pool, origin: string, code: string, roundId: string, tokens: string[]) {
  const players: ReturnType<typeof subscribe>[] = []
  const counts = { initial: 0, presence: 0, votes: 0, extra: 0, limited: 0, sql: 0 }
  const originalFetch = globalThis.fetch
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let voting = false
  let pending = 0
  async function waitFor(ready: () => boolean) {
    const deadline = performance.now() + 5000
    while (pending || !ready()) {
      assert(!counts.limited && performance.now() < deadline, JSON.stringify(counts))
      await delay(2)
    }
  }

  // Count completed SQL commands on every connection used during voting, including snapshot reads.
  const countQuery = () => { counts.sql++ }
  const acquire = (client: PoolClient) => client.connection.on('readyForQuery', countQuery)
  const release = (_error: Error | undefined, client: PoolClient) => client.connection.off('readyForQuery', countQuery)
  Object.defineProperty(globalThis, 'document', { configurable: true, value: Object.assign(new EventTarget(), { hidden: false }) })
  globalThis.fetch = async (url, options) => {
    assert(typeof url === 'string' && url.startsWith('/api/rooms/'))
    if (url.endsWith('/presence')) counts.presence++
    else if (options?.method === 'PUT') counts.votes++
    else if (options?.method === 'GET') counts[voting ? 'extra' : 'initial']++
    pending++
    try {
      const response = await originalFetch(new URL(url, origin), options)
      if (response.status === 429) counts.limited++
      return response
    } finally {
      pending--
    }
  }
  try {
    for (const token of tokens) players.push(subscribe(origin, code, token))
    await waitFor(() => players.every(({ state }) => state.snapshot))
    const movies = players[0].state.snapshot!.round!.movies
    assert.equal(movies.length, 10)
    voting = true
    pool.on('acquire', acquire)
    pool.on('release', release)
    for (const player of players) {
      const { state, token, subscription } = player
      for (const movie of movies) {
        state.saving = true
        state.snapshot = await submitRoomVote(code, token, roundId, movie.id, 'watch')
        state.saving = false
        subscription.flushChanges()
        const { revision } = state.snapshot
        const recipients = movie === movies.at(-1) ? players : [player]
        await waitFor(() => recipients.every(({ state }) =>
          state.events.at(-1) === revision && state.snapshot?.revision === revision))
      }
    }
    const result = players[0].state.snapshot!.round!.result
    assert.equal(result?.completed, players.length)
    assert.equal(result.shortlist.length, 3)
    for (const { state } of players) {
      assert.equal(state.events.length, movies.length - 1 + players.length)
      assert.deepEqual(state.snapshot!.round!.result, result)
    }
  } finally {
    pool.off('acquire', acquire)
    pool.off('release', release)
    for (const player of players) player.subscription.stop()
    globalThis.fetch = originalFetch
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument)
    else Reflect.deleteProperty(globalThis, 'document')
  }
  const { rows: [stored] } = await pool.query(
    `SELECT count(*)::int AS total, count(DISTINCT (participant_id, movie_id))::int AS ballots
     FROM film_app.round_votes WHERE round_id = $1`, [roundId])
  const measured = { ...counts, lost: counts.votes - stored.ballots, duplicates: stored.total - stored.ballots }
  assert.equal(measured.lost, 0)
  assert.equal(measured.duplicates, 0)
  assert.equal(counts.initial, players.length)
  assert.equal(counts.presence, players.length)
  assert.equal(counts.limited, 0)
  assert(counts.extra <= players.length * (players.length - 1), JSON.stringify(measured))
  return measured
}
