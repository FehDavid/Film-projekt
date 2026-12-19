// From the repository root: tsx --tsconfig server/tsconfig.json server/test/catalog-benchmark.ts
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { Socket } from 'node:net'
import { Logger } from '@nestjs/common'
import type { Pool } from 'pg'
import type { RoomSnapshot } from '../../shared/rooms.js'
import { genres, type Genre, type MovieSelection } from '../../src/movie-types.js'
import { createApp } from '../src/app.js'
import { Rooms } from '../src/rooms.js'
import { createCatalogFixture } from './catalog-fixture.js'

const warmups = 5
const samples = 50
const genreKeys = Object.keys(genres) as Genre[]
const key = () => randomBytes(32).toString('hex')
const preference = (i: number) => ({ genres: [genreKeys[i % genreKeys.length]], familiarity: 'any' })
const rounded = (x: number) => Number(x.toFixed(3))
type Metrics = Record<string, number>
type Results = Record<string, Metrics[]>

function summarize(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  const at = (q: number) => rounded(sorted[Math.ceil(q * sorted.length) - 1])
  return { mean: rounded(values.reduce((a, b) => a + b) / values.length), p50: at(.5), p95: at(.95), max: at(1) }
}

function report(results: Results) {
  return Object.fromEntries(Object.entries(results).map(([operation, rows]) => [operation, {
    count: rows.length,
    ...Object.fromEntries(Object.keys(rows[0]).map(field => [field, summarize(rows.map(row => row[field]))])),
  }]))
}

// The fixture is private to this process. Only the serial tests use this connection.
// Socket counters measure real PostgreSQL protocol traffic, excluding startup and TCP overhead.
async function meter(pool: Pool) {
  const client = await pool.connect()
  const { connection } = client
  assert(connection.stream instanceof Socket && connection.stream.remoteAddress === '127.0.0.1')
  const socket = connection.stream
  let dbMs = 0, sql = 0, start = 0, reads = 0, catalogMs = 0, catalogBytes = 0, catalogRows = 0
  let catalog = false, catalogQueries = 0
  const original = client.query
  client.query = new Proxy(original, {
    apply(target, receiver, args) {
      start = performance.now()
      reads = socket.bytesRead
      catalog = typeof args[0] === 'string' && args[0].includes("'' AS synopsis")
      return Reflect.apply(target, receiver, args)
    },
  })
  function complete() {
    sql++
    const elapsed = performance.now() - start
    dbMs += elapsed
    if (catalog) {
      catalogQueries++
      catalogMs += elapsed
      catalogBytes += socket.bytesRead - reads
    }
  }
  function countRows() { if (catalog) catalogRows++ }
  connection.on('readyForQuery', complete)
  connection.on('dataRow', countRows)
  client.release()
  return {
    read() {
      assert.equal(pool.totalCount, 1, 'Serial measurement requires a single PostgreSQL connection')
      assert(!socket.destroyed)
      return { dbMs, sql, dbInBytes: socket.bytesRead, dbOutBytes: socket.bytesWritten, catalogMs, catalogBytes, catalogRows, catalogQueries }
    },
    stop() {
      client.query = original
      connection.off('readyForQuery', complete)
      connection.off('dataRow', countRows)
    },
  }
}

type Request = <T = RoomSnapshot>(name: string, path: string, method: string, body?: object, token?: string) => Promise<T>

async function withApp(pool: Pool, results: Results, task: (request: Request, origin: string) => Promise<void>, serial = true) {
  const app = await createApp({ pool, publicOrigin: 'http://127.0.0.1', production: false })
  try {
    const db = serial ? await meter(pool) : null
    let serviceMs = 0
    if (serial) {
      const rooms = app.get(Rooms)
      for (const method of ['startSoloRound', 'create', 'rename', 'join', 'start', 'submitPreference', 'get', 'submitVote'] as const) {
        Object.defineProperty(rooms, method, { value: async (...args: unknown[]) => {
          const started = performance.now()
          const value = await Reflect.apply(Rooms.prototype[method], rooms, args)
          serviceMs = performance.now() - started
          return value
        } })
      }
    }
    await app.listen(0, '127.0.0.1')
    const origin = await app.getUrl()
    const request: Request = async (name, path, method, body, token) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (token) headers.Authorization = 'Bearer ' + token
      else if (path.startsWith('/rooms')) headers['Idempotency-Key'] = key()
      const payload = JSON.stringify(body)
      const previous = db?.read()
      serviceMs = 0
      const started = performance.now()
      const response = await fetch(origin + '/api' + path, { method, body: payload, headers, signal: AbortSignal.timeout(8000) })
      const raw = await response.text()
      assert(response.ok, name + ' HTTP ' + response.status)
      const value = JSON.parse(raw)
      const row: Metrics = { httpMs: performance.now() - started, responseBytes: Buffer.byteLength(raw),
        requestBytes: Buffer.byteLength(payload ?? '') }
      if (db && previous) {
        assert(serviceMs > 0)
        row.serviceMs = serviceMs
        const next = db.read()
        for (const field of Object.keys(next) as (keyof typeof next)[]) row[field] = next[field] - previous[field]
        assert(row.sql > 0 && row.dbInBytes > 0)
      }
      ;(results[name] ??= []).push(row)
      return value
    }
    await task(request, origin)
    db?.stop()
  } finally {
    await app.close()
  }
}

async function solo(request: Request, i: number, name = 'solo', retry = true) {
  const data = { requestId: randomUUID(), preference: preference(i) }
  const round = await request<MovieSelection>(name, '/movies/solo-rounds', 'POST', data)
  assert.equal(new Set(round.movies.map(m => m.id)).size, 10)
  assert.equal(Object.keys(round.metadata ?? {}).length, 10)
  if (retry) assert.deepEqual(await request<MovieSelection>('soloRetry', '/movies/solo-rounds', 'POST', data), round)
}

type Ticket = { token: string; room: RoomSnapshot }

async function prepareGroup(request: Request, players: number, choose: typeof preference) {
  const host = await request<Ticket>('create', '/rooms', 'POST')
  const path = '/rooms/' + host.room.code
  const tokens = [host.token]
  let { revision } = await request('rename', path + '/me', 'PATCH', { nickname: 'Host' }, host.token)
  for (let member = 1; member < players; member++) {
    const guest = await request<Ticket>('join', path + '/join', 'POST', { nickname: 'Player ' + member })
    tokens.push(guest.token)
    revision = guest.room.revision
  }
  const { roundId } = await request('start', path + '/start', 'POST', { revision }, host.token)
  assert(roundId)
  for (let member = 0; member < players - 1; member++) {
    await request('preference', path + '/preferences', 'PUT', { roundId, ...choose(member) }, tokens[member])
  }
  const { round } = await request('lastPreference', path + '/preferences', 'PUT',
    { roundId, ...choose(players - 1) }, tokens.at(-1))
  assert(round && round.movies.length === 10)
  assert.equal(new Set(round.movies.map(m => m.id)).size, 10)
  return { host, path, tokens, roundId, round }
}

async function group(request: Request, i: number, players = 2) {
  const { host, path, tokens, roundId, round } = await prepareGroup(request, players, member => preference(i + member))
  const snapshot = await request('snapshot', path, 'GET', undefined, host.token)
  assert.deepEqual(snapshot.round?.movies, round.movies)
  for (const token of tokens) {
    for (const [position, movie] of round.movies.entries()) {
      const final = token === tokens.at(-1) && position === 9
      const vote = position < 3 ? 'watch' : 'skip'
      const state: RoomSnapshot = await request(final ? 'lastVote' : 'vote', path + '/votes/' + movie.id, 'PUT', { roundId, vote }, token)
      if (!final) assert.equal(state.round?.result, null)
      else {
        const result = state.round?.result
        assert.equal(result?.completed, players)
        assert.deepEqual(result?.shortlist.map(v => v.movie.id), round.movies.slice(0, 3).map(m => m.id))
        assert.deepEqual((await request('results', path, 'GET', undefined, host.token)).round?.result, result)
      }
    }
  }
}

async function benchmark(edition: 'before' | 'after') {
  const { pool, close } = await createCatalogFixture(edition)
  try {
    const warm: Results = {}, results: Results = {}, load: Results = {}
    const active = edition === 'before' ? 1994 : 4991
    const eligible = edition === 'before' ? 1991 : 4991
    // The only incomplete active records in these fixtures are missing poster URLs.
    const { rows } = await pool.query<{ genres: Genre[]; complete: boolean }>(
      `SELECT c.genres, m.poster_url IS NOT NULL AS complete FROM film_app.movie_catalog c
       LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id WHERE c.catalog_active`)
    assert.equal(rows.length, active)
    const complete = rows.filter(row => row.complete)
    assert.equal(complete.length, eligible)
    const batch = async (index: number, record: Results) => withApp(pool, record, async request => {
      // Ten solo requests per isolated test app, including retries. Keep normal rate limits enabled.
      for (let n = 0; n < 5; n++) {
        await solo(request, index + n)
        await group(request, index + n)
      }
    })
    await batch(0, warm)
    const started = performance.now(), cpu = process.cpuUsage()
    const memory = [process.memoryUsage().rss]
    for (let index = 0; index < samples; index += 5) {
      await batch(index, results)
      memory.push(process.memoryUsage().rss)
    }
    const elapsedMs = performance.now() - started
    const usage = process.cpuUsage(cpu)
    const resource = { elapsedMs: rounded(elapsedMs), nodeCpuMs: rounded((usage.user + usage.system) / 1000),
      nodeRssStart: memory[0], nodeRssSampleMax: Math.max(...memory), nodeRssEnd: memory.at(-1) }
    for (const field of ['solo', 'lastPreference']) {
      assert.equal(results[field].length, samples)
      for (const [i, row] of results[field].entries()) {
        const requested = field === 'solo' ? preference(i).genres : [...preference(i).genres, ...preference(i + 1).genres]
        const expected = complete.filter(m => m.genres.some(g => requested.includes(g))).length
        assert.equal(row.catalogQueries, 1, `${field} #${i} unexpected fallback`)
        assert.equal(row.catalogRows, expected, `${field} #${i} (${requested})`)
      }
    }
    assert(results.soloRetry.every(row => row.catalogQueries === 0 && row.catalogRows === 0))
    let concurrentRoomsMs = 0
    await withApp(pool, load, async request => {
      await solo(request, 0, 'singleSolo', false)
      await Promise.all([0, 1, 2, 3].map(i => solo(request, i, 'parallelSolo', false)))
      const start = performance.now()
      await Promise.all([2, 3, 5].map(players => group(request, players, players)))
      concurrentRoomsMs = rounded(performance.now() - start)
    }, false)
    const perRound = (operations: string[]) => {
      const rows = operations.flatMap(key => results[key])
      return Object.fromEntries(['httpMs', 'sql', 'dbInBytes', 'dbOutBytes', 'requestBytes', 'responseBytes'].map(field =>
        [field, rounded(rows.reduce((sum, value) => sum + value[field], 0) / samples)]))
    }
    return { active, eligible, firstSoloMs: rounded(warm.solo[0].httpMs), resource, measured: report(results),
      soloRoundMean: perRound(['solo']), groupRoundMean: perRound(Object.keys(results).filter(n => !n.startsWith('solo'))),
      concurrentRoomsMs, concurrent: report(load) }
  } finally {
    await close()
  }
}

// Compare the same selection and voting endpoints at each supported test size.
async function benchmarkUi() {
  const { pool, close } = await createCatalogFixture('after')
  try {
    const { rowCount } = await pool.query('SELECT id FROM film_app.movie_catalog WHERE catalog_active')
    assert.equal(rowCount, 4991)
    const rounds = []
    for (const players of [1, 2, 5, 10]) {
      // Keep batches below the normal per-source limits, including 100 votes in a ten-player round.
      const batch = players === 10 ? 2 : 5
      const run = async (count: number) => {
        const rows: Results = {}
        for (let start = 0; start < count; start += batch) {
          await withApp(pool, rows, async request => {
            for (let i = start; i < Math.min(count, start + batch); i++) {
              if (players === 1) await solo(request, i, 'solo', false)
              else await group(request, i, players)
            }
          })
        }
        return rows
      }
      await run(warmups)
      const rows = await run(samples)
      assert.equal((players === 1 ? rows.solo : rows.lastPreference).length, samples)
      if (players > 1) assert.equal(rows.lastVote.length, samples)
      rounds.push({ players, measured: report(rows) })
      console.log(`${players} player(s): ${samples} rounds measured`)
    }
    return { node: process.version, active: rowCount, warmups, samples, rounds }
  } finally {
    await close()
  }
}

Logger.overrideLogger(['error'])
if (process.argv.includes('--live')) {
  const { measureLiveRound } = await import('./live-round.js')
  const { pool, close } = await createCatalogFixture('after')
  try {
    for (const players of [2, 5, 10]) {
      await withApp(pool, {}, async (request, origin) => {
        const { host, tokens, roundId } = await prepareGroup(request, players, () => ({ genres: ['drama'], familiarity: 'any' }))
        const counts = await measureLiveRound(pool, origin, host.room.code, roundId, tokens)
        console.log({ players, ...counts })
      }, false)
    }
  } finally {
    await close()
  }
} else if (process.argv.includes('--ui-ux')) {
  const output = await benchmarkUi()
  await writeFile('outputs/catalog-5000/benchmark-ui-ux.json', JSON.stringify(output, null, 2) + '\n', 'utf8')
} else {
  const before = await benchmark('before')
  const after = await benchmark('after')
  const output = { node: process.version, warmups, samples, before, after }
  await writeFile('outputs/catalog-5000/benchmark-filtered.json', JSON.stringify(output, null, 2) + '\n', 'utf8')
  console.log({ before: before.soloRoundMean, after: after.soloRoundMean })
}
