import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { generateSynopsis, MovieSynopsisWorker, processMovieSynopsis, readSynopsisConfig } from '../src/movie-synopsis.js'

const config = { apiKey: 'test', model: 'test' }
const gemini = { provider: 'gemini', apiKey: 'gemini-test', model: 'gemini-3.5-flash-lite' } as const
const draft = 'Egy hacker titokzatos uzenetet kap.'
const movie = { imdb_id: 'tt0133093', title: 'Matrix', year: 1999, synopsis_source: 'A hacker gets a strange message.' }
let cluster: EmbeddedPostgres | undefined
let workingDir: string | undefined
let owner: Pool
let runtime: Pool

function providerReply(text: string, status = 'completed'): Response {
  return Response.json({ status, output: [{ type: 'message', status, content: [{ type: 'output_text', text }] }] })
}

function geminiReply(text: string): Response {
  return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
}

async function availablePort(): Promise<number> {
  const socket = createServer()
  await new Promise<void>((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const address = socket.address()
  assert(address && typeof address === 'object')
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  return address.port
}

before(async () => {
  const port = await availablePort()
  workingDir = await mkdtemp(join(tmpdir(), 'film-synopsis-'))
  const password = randomBytes(32).toString('hex')
  const ownerUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const runtimeUrl = `postgresql://film_app_runtime:${randomBytes(32).toString('hex')}@127.0.0.1:${port}/postgres`
  cluster = new EmbeddedPostgres({ databaseDir: join(workingDir, 'data'), port, password, persistent: false,
    autoRehydrateSymlinks: true, initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {} })
  await cluster.initialise()
  await cluster.start()
  execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
    env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl, DATABASE_URL: runtimeUrl, DATABASE_SSL_CA: '' },
  })
  owner = new Pool({ connectionString: ownerUrl })
  runtime = new Pool({ connectionString: runtimeUrl })
})

beforeEach(async () => {
  await owner.query('DELETE FROM film_app.movie_catalog; TRUNCATE film_app.gemini_synopsis_requests')
})

after(async () => {
  await runtime?.end()
  await owner?.end()
  if (cluster) {
    const stopped = cluster.stop()
    if (process.platform === 'win32' && workingDir) {
      // Embedded PostgreSQL uses taskkill on Windows, which restricted runners may reject.
      const { pg_ctl } = await import('@embedded-postgres/windows-x64')
      try {
        execFileSync(pg_ctl, ['stop', '-D', join(workingDir, 'data'), '-m', 'fast', '-W'])
      } catch (error) {
        if (!String((error as { stderr?: Buffer }).stderr).includes('does not exist')) throw error
      }
    }
    await stopped
  }
  if (workingDir) await rmdir(workingDir).catch(() => {})
})

function synopsisQueue() {
  const checks: number[] = []
  const queue = { ready: false, retryMs: 0, cooldownMs: 0, unavailable: false }
  const client = Object.assign(new EventEmitter(), {
    async query(sql: string) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ acquired: true }] }
      if (sql.includes('pg_advisory_unlock')) return { rows: [{ unlocked: true }] }
      if (sql.includes('movie_synopsis_provider_gate')) return { rows: [{ wait_ms: queue.cooldownMs }] }
      if (sql.includes('UPDATE film_app.movie_catalog')) {
        queue.ready = false
        return { rows: [] }
      }
      return { rows: queue.ready ? [{ ...movie, id: 'a', synopsis_attempts: 0, retry_ms: queue.retryMs }] : [] }
    },
    release() {},
  })
  const pool = { connect: async () => {
    checks.push(Date.now())
    if (queue.unavailable) throw new Error('database unavailable')
    return client
  } } as unknown as Pool
  return { checks, queue, worker: new MovieSynopsisWorker(pool, config) }
}

test('an idle day backs off synopsis checks from 30 seconds to five minutes', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const { checks, worker } = synopsisQueue()
  worker.onModuleInit()
  try {
    for (let i = 0; i <= 2880; i++) {
      context.mock.timers.tick(i ? 30_000 : 0)
      await setImmediate()
    }
    context.diagnostic(`24h after startup: ${checks.length - 1} synopsis checks`)
    assert.deepEqual(checks.slice(0, 7), [0, 30_000, 90_000, 210_000, 450_000, 750_000, 1_050_000])
    assert.equal(checks.length, 291)
  } finally {
    await worker.onModuleDestroy()
  }
  context.mock.timers.tick(300_000)
  await setImmediate()
  assert.equal(checks.length, 291)
})

test('synopsis checks respect retry, provider and database waits and reset after work', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const requests = context.mock.method(globalThis, 'fetch', async () => providerReply('SKIP'))
  const { checks, queue, worker } = synopsisQueue()
  async function advance(ms: number) {
    const count = checks.length
    context.mock.timers.tick(ms - 1)
    await setImmediate()
    assert.equal(checks.length, count)
    context.mock.timers.tick(1)
    await setImmediate()
    assert.equal(checks.length, count + 1)
  }
  worker.onModuleInit()
  try {
    context.mock.timers.tick(0)
    await setImmediate()
    await advance(30_000)
    queue.ready = true
    queue.retryMs = 7_500
    await advance(60_000)
    assert.equal(requests.mock.callCount(), 0)
    queue.retryMs = 0
    await advance(7_500)
    assert.equal(requests.mock.callCount(), 1)
    await advance(250)
    queue.cooldownMs = 360_000
    await advance(30_000)
    queue.cooldownMs = 0
    queue.unavailable = true
    await advance(360_000)
    queue.unavailable = false
    await advance(60_000)
  } finally {
    await worker.onModuleDestroy()
  }
})

test('rejects an incomplete draft before asking the verifier to approve it', async () => {
  let calls = 0
  await assert.rejects(generateSynopsis(movie, config, new AbortController().signal, async () => {
    return providerReply(++calls === 1 ? draft : 'PASS', calls === 1 ? 'incomplete' : 'completed')
  }))
  assert.equal(calls, 1)
})

test('Gemini writes and checks a synopsis using the source and its visible response text', async () => {
  let calls = 0
  const synopsis = await generateSynopsis(movie, gemini, new AbortController().signal, async (url, options) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    assert.equal(new Headers(options?.headers).get('x-goog-api-key'), gemini.apiKey)
    const request = JSON.parse(String(options?.body))
    const input = JSON.parse(request.contents[0].parts[0].text)
    assert.equal(input.plot, movie.synopsis_source)
    assert.equal(input.draft, ++calls === 1 ? undefined : draft)
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { thought: true, text: 'Internal thought' }, { text: calls === 1 ? draft : 'PASS' },
    ] } }] })
  })
  assert.equal(calls, 2)
  assert.equal(synopsis, draft)
})

test('Gemini discards text that was cut off before completion', async () => {
  let calls = 0
  await assert.rejects(generateSynopsis(movie, gemini, new AbortController().signal, async () => {
    calls++
    return Response.json({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: draft }] } }] })
  }), /incomplete text/)
  assert.equal(calls, 1)
})

test('only enables Gemini after free-tier confirmation and uses 80% of its verified request limits', () => {
  const env = { GEMINI_API_KEY: 'gemini-test', OPENAI_API_KEY: 'openai-test',
    GEMINI_SYNOPSIS_RPM: '10', GEMINI_SYNOPSIS_RPD: '250' }
  assert.equal(readSynopsisConfig(env), undefined)
  assert.equal(readSynopsisConfig({ ...env, GEMINI_SYNOPSIS_FREE_TIER: 'true', GEMINI_SYNOPSIS_RPD: '2' }), undefined)
  assert.equal(readSynopsisConfig({ OPENAI_API_KEY: 'openai-test', GEMINI_SYNOPSIS_BACKFILL: 'all' }), undefined)
  assert.deepEqual(readSynopsisConfig({ ...env, GEMINI_SYNOPSIS_FREE_TIER: 'true' }), {
    ...gemini, pilotOnly: true, quota: { requestsPerMinute: 8, requestsPerDay: 200 },
  })
  assert.equal(readSynopsisConfig({ ...env, GEMINI_SYNOPSIS_FREE_TIER: 'true', GEMINI_SYNOPSIS_BACKFILL: 'all' })?.pilotOnly, false)
})

test('publishes only matched and verified Gemini batch rows and retries invalid titles individually', async () => {
  const quota = { requestsPerMinute: 10, requestsPerDay: 4 }
  const signal = new AbortController().signal
  await owner.query(`INSERT INTO film_app.movie_catalog
      (id, imdb_id, title, year, genres, familiarity, synopsis_source, synopsis_recovery_status, synopsis_recovery_pilot)
    SELECT ordinal::text, 'tt' || lpad(ordinal::text, 7, '0'), 'Title', 2010, ARRAY['drama'], 'known',
      'Plot', 'queued', ordinal <> 0 FROM generate_series(0, 5) AS ordinal`)
  let calls = 0
  const draftFor = (number: number) => `${draft} ${number}`
  const step = await processMovieSynopsis(runtime, { ...gemini, quota, pilotOnly: true }, signal, async (_url, options) => {
    const body = JSON.parse(String(options?.body))
    const input = JSON.parse(body.contents[0].parts[0].text)
    const ids = input.map((entry: { imdb_id: string }) => entry.imdb_id)
    assert.equal(body.generationConfig.responseMimeType, 'application/json')
    if (++calls === 1) {
      assert.deepEqual(ids, ['tt0000001', 'tt0000002', 'tt0000003', 'tt0000004', 'tt0000005'])
      return geminiReply(JSON.stringify([
        { imdb_id: ids[4], synopsis: draftFor(5) }, { imdb_id: ids[0], synopsis: draftFor(1) },
        { imdb_id: ids[1], synopsis: draftFor(2) }, { imdb_id: ids[1], synopsis: draftFor(3) },
        { imdb_id: ids[2], synopsis: '<invalid>' }, { imdb_id: ids[3], synopsis: draftFor(4) },
        { imdb_id: 'tt9999999', synopsis: draft },
      ]))
    }
    assert.deepEqual(ids, ['tt0000001', 'tt0000004', 'tt0000005'])
    assert.deepEqual(input.map((entry: { draft: string }) => entry.draft), [draftFor(1), draftFor(4), draftFor(5)])
    await owner.query("UPDATE film_app.movie_catalog SET synopsis = 'Manual text.' WHERE id = '5'")
    return geminiReply(JSON.stringify([
      { imdb_id: ids[2], verdict: 'PASS' }, { imdb_id: ids[0], verdict: 'PASS' }, { imdb_id: ids[1], verdict: 'FAIL' },
    ]))
  })
  assert.equal(step.kind, 'worked')
  assert.equal(calls, 2)
  assert.deepEqual((await owner.query(`SELECT id, synopsis, synopsis_attempts FROM film_app.movie_catalog ORDER BY id`)).rows, [
    { id: '0', synopsis: null, synopsis_attempts: 0 },
    { id: '1', synopsis: draftFor(1), synopsis_attempts: 1 },
    { id: '2', synopsis: null, synopsis_attempts: 1 },
    { id: '3', synopsis: null, synopsis_attempts: 1 },
    { id: '4', synopsis: null, synopsis_attempts: 1 },
    { id: '5', synopsis: 'Manual text.', synopsis_attempts: 0 },
  ])
  await owner.query("UPDATE film_app.movie_catalog SET synopsis_next_attempt_at = now() WHERE id = '2'")
  await processMovieSynopsis(runtime, { ...gemini, quota, pilotOnly: true }, signal, async (_url, options) => {
    const body = JSON.parse(String(options?.body))
    const input = JSON.parse(body.contents[0].parts[0].text)
    assert.equal(Array.isArray(input), false)
    return geminiReply(++calls === 3 ? draft : 'PASS')
  })
  assert.equal(calls, 4)
  assert.equal((await owner.query("SELECT synopsis FROM film_app.movie_catalog WHERE id = '2'")).rows[0].synopsis, draft)
  assert.equal((await owner.query('SELECT count(*)::int AS requests FROM film_app.gemini_synopsis_requests')).rows[0].requests, 4)
  await owner.query("UPDATE film_app.movie_catalog SET synopsis_next_attempt_at = now() WHERE id = '3'")
  const exhausted = await processMovieSynopsis(runtime, { ...gemini, quota, pilotOnly: true }, signal, async () => {
    calls++
    return geminiReply('SKIP')
  })
  assert.equal(exhausted.kind, 'idle')
  assert(exhausted.waitMs !== undefined && exhausted.waitMs > 0)
  assert.equal(calls, 4)
})

test('Gemini pauses the queue for a model configuration error without consuming attempts', async () => {
  const { processMovieSynopsis } = await import('../src/movie-synopsis.js')
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, synopsis_source)
    VALUES ('a', 'tt0000001', 'Title', 2010, ARRAY['drama'], 'known', 'Plot')`)
  try {
    const result = await processMovieSynopsis(runtime, gemini, new AbortController().signal, async () =>
      new Response(null, { status: 404 }))
    assert.equal(result.kind, 'provider-paused')
    assert.equal((await owner.query('SELECT synopsis_attempts FROM film_app.movie_catalog')).rows[0].synopsis_attempts, 0)
  } finally {
    await owner.query("UPDATE film_app.movie_synopsis_provider_gate SET cooldown_until = '-infinity'")
  }
})

test('a Gemini quota reservation failure leaves the title available for the worker to retry', async () => {
  await owner.query(`INSERT INTO film_app.movie_catalog
      (id, imdb_id, title, year, genres, familiarity, synopsis_source, synopsis_attempts)
    VALUES ('a', 'tt0000001', 'Title', 2010, ARRAY['drama'], 'known', 'Plot', 2)`)
  await owner.query('REVOKE INSERT ON film_app.gemini_synopsis_requests FROM film_app_runtime')
  const quota = { requestsPerMinute: 10, requestsPerDay: 10 }
  const signal = new AbortController().signal
  let providerCalls = 0
  try {
    await assert.rejects(processMovieSynopsis(runtime, { ...gemini, quota }, signal, async () => {
      providerCalls++
      return geminiReply('SKIP')
    }), { code: '42501' })
    assert.equal(providerCalls, 0)
    const { rows: [title] } = await owner.query(`SELECT synopsis_attempts, synopsis_issue, synopsis_next_attempt_at
      FROM film_app.movie_catalog WHERE id = 'a'`)
    assert.deepEqual(title, { synopsis_attempts: 2, synopsis_issue: null, synopsis_next_attempt_at: null })
  } finally {
    await owner.query('GRANT INSERT ON film_app.gemini_synopsis_requests TO film_app_runtime')
  }

  const step = await processMovieSynopsis(runtime, { ...gemini, quota }, signal, async () => {
    providerCalls++
    return geminiReply(providerCalls === 1 ? draft : 'PASS')
  })
  assert.equal(step.kind, 'worked')
  assert.equal((await owner.query("SELECT synopsis FROM film_app.movie_catalog WHERE id = 'a'")).rows[0].synopsis, draft)
})

test('allows subsequent titles to publish during a retry and retires the failing title after three attempts', async () => {
  const { processMovieSynopsis } = await import('../src/movie-synopsis.js')
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, synopsis_source)
    VALUES ('a', 'tt0000001', 'Fails', 2010, ARRAY['drama'], 'known', 'Plot'),
      ('b', 'tt0000002', 'Publishes', 2011, ARRAY['drama'], 'known', 'Plot'),
      ('c', 'tt0000003', 'Review', 2012, ARRAY['drama'], 'known', 'Plot')`)
  const fetcher: typeof fetch = async (_url, options) => {
    const input = JSON.parse(JSON.parse(String(options?.body)).input)
    if (input.title === 'Fails') return new Response(null, { status: 500 })
    if (input.title === 'Review') return providerReply('SKIP')
    return providerReply(input.draft ? 'PASS' : draft)
  }
  const step = () => processMovieSynopsis(runtime, config, new AbortController().signal, fetcher)
  await step()
  await step()
  await step()
  const waiting = await step()
  assert.equal(waiting.kind, 'idle')
  assert(waiting.retryInMs && waiting.retryInMs > 0 && waiting.retryInMs <= 30_000)
  const state = () => owner.query(`SELECT id, synopsis, synopsis_issue, synopsis_attempts,
    synopsis_next_attempt_at > now() AS waits FROM film_app.movie_catalog ORDER BY id`)
  assert.deepEqual((await state()).rows, [
    { id: 'a', synopsis: null, synopsis_issue: null, synopsis_attempts: 1, waits: true },
    { id: 'b', synopsis: draft, synopsis_issue: null, synopsis_attempts: 1, waits: null },
    { id: 'c', synopsis: null, synopsis_issue: 'review-required', synopsis_attempts: 1, waits: null },
  ])
  for (let retry = 0; retry < 2; retry++) {
    await owner.query("UPDATE film_app.movie_catalog SET synopsis_next_attempt_at = now() WHERE id = 'a'")
    await step()
  }
  assert.deepEqual((await state()).rows[0], {
    id: 'a', synopsis: null, synopsis_issue: 'generation-failed', synopsis_attempts: 3, waits: null,
  })
  assert.equal((await step()).kind, 'idle')
})

test('pauses generation across workers for provider quota without incrementing a title attempt', async () => {
  const { processMovieSynopsis } = await import('../src/movie-synopsis.js')
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, synopsis_source)
    VALUES ('a', 'tt0000001', 'Title', 2010, ARRAY['drama'], 'known', 'Plot')`)
  await owner.query("UPDATE film_app.movie_synopsis_provider_gate SET cooldown_until = '-infinity'")
  const signal = new AbortController().signal
  const first = await processMovieSynopsis(runtime, config, signal, async () =>
    new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
  assert.equal(first.kind, 'provider-paused')
  assert(first.waitMs >= 119_000)
  let calls = 0
  const second = await processMovieSynopsis(runtime, config, signal, async () => {
    calls++
    return providerReply('SKIP')
  })
  assert.equal(second.kind, 'idle')
  assert.equal(calls, 0)
  assert.equal((await owner.query('SELECT synopsis_attempts FROM film_app.movie_catalog')).rows[0].synopsis_attempts, 0)
  await owner.query("UPDATE film_app.movie_synopsis_provider_gate SET cooldown_until = '-infinity'")
})

test('losing the locked session aborts HTTP and a new worker can resume without losing an attempt', async () => {
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, synopsis_source)
    VALUES ('a', 'tt0000001', 'Title', 2010, ARRAY['drama'], 'known', 'Plot')`)
  const shutdown = new AbortController()
  let calls = 0
  let aborted = false
  await assert.rejects(processMovieSynopsis(runtime, config, shutdown.signal, async (_url, options) => {
    calls++
    const { rows: [locked] } = await owner.query(`SELECT pid, xact_start FROM pg_stat_activity
      JOIN pg_locks USING (pid) WHERE locktype = 'advisory' AND classid = 18891 AND objid = 7 AND granted`)
    assert.equal(locked.xact_start, null)
    await owner.query('SELECT pg_terminate_backend($1)', [locked.pid])
    const signal = options!.signal!
    try { await delay(3000, undefined, { signal }) } finally { aborted = signal.aborted }
    return providerReply(draft)
  }), /terminat|connection/i)
  assert(aborted)
  assert.equal(calls, 1)
  assert(!shutdown.signal.aborted)
  assert.equal((await owner.query('SELECT synopsis_attempts FROM film_app.movie_catalog')).rows[0].synopsis_attempts, 0)
  const next = await processMovieSynopsis(runtime, config, shutdown.signal, async () => providerReply('SKIP'))
  assert.equal(next.kind, 'worked')
  assert.equal(runtime.totalCount, runtime.idleCount)
})

test('shutdown during verification leaves the title available without publishing or consuming an attempt', async () => {
  const { processMovieSynopsis } = await import('../src/movie-synopsis.js')
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, synopsis_source)
    VALUES ('a', 'tt0000001', 'Title', 2010, ARRAY['drama'], 'known', 'Plot')`)
  const shutdown = new AbortController()
  await processMovieSynopsis(runtime, config, shutdown.signal, async (_url, options) => {
    const input = JSON.parse(JSON.parse(String(options?.body)).input)
    if (!input.draft) return providerReply(draft)
    shutdown.abort()
    return providerReply('PASS')
  })
  const { rows } = await owner.query('SELECT synopsis, synopsis_attempts, synopsis_issue FROM film_app.movie_catalog')
  assert.deepEqual(rows, [{ synopsis: null, synopsis_attempts: 0, synopsis_issue: null }])
})

test('dry-runs a capped legacy source recovery and never selects the same missing result twice', async () => {
  const { recoverMovieSynopsisSources, reportMovieSynopses } = await import('../src/movie-synopsis-recovery.js')
  await owner.query(`INSERT INTO film_app.movie_catalog
      (id, imdb_id, title, year, genres, familiarity, synopsis, synopsis_issue, synopsis_recovery_status)
    SELECT 'movie-' || ordinal, 'tt' || lpad(ordinal::text, 7, '0'), 'Title', 2010, ARRAY['drama'], 'known', ' ',
      'missing-source', CASE WHEN ordinal <= 21 THEN 'eligible' END FROM generate_series(1, 22) AS ordinal`)
  const preview = await recoverMovieSynopsisSources(owner, { apply: false, limit: 20 })
  assert.equal(preview.length, 20)
  await assert.rejects(recoverMovieSynopsisSources(owner, { apply: true, remaining: true }), /pilot/i)
  assert.equal((await owner.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 0)
  assert.deepEqual(await recoverMovieSynopsisSources(owner, { apply: true, limit: 20 }), preview)
  assert.equal((await owner.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 20)
  await assert.rejects(recoverMovieSynopsisSources(owner, { apply: true, limit: 20 }), /pilot/i)
  await assert.rejects(recoverMovieSynopsisSources(owner, { apply: true, remaining: true }), /pilot/i)
  const queuedReport = await reportMovieSynopses(runtime)
  assert.equal(queuedReport.recovery['waiting-for-source'], 20)
  await owner.query(`DELETE FROM film_app.movie_metadata_jobs;
    UPDATE film_app.movie_catalog SET synopsis_issue = 'missing-source' WHERE synopsis_recovery_status = 'queued'`)
  await assert.rejects(recoverMovieSynopsisSources(owner, { apply: false, remaining: true }), /pilot/i)
  const processedReport = await reportMovieSynopses(runtime)
  assert.equal(processedReport.recovery['missing-source'], 20)
  assert.equal(processedReport.recovery.eligible, 1)
  await owner.query(`UPDATE film_app.movie_catalog SET synopsis_source = 'Plot', synopsis_issue = NULL
    WHERE imdb_id = 'tt0000001'`)
  const remaining = await recoverMovieSynopsisSources(owner, { apply: false, remaining: true })
  assert.deepEqual(remaining.map(row => row.imdb_id), ['tt0000021'])
  assert.deepEqual(await recoverMovieSynopsisSources(owner, { apply: true, remaining: true }), remaining)
  assert.deepEqual(await recoverMovieSynopsisSources(owner, { apply: false, remaining: true }), [])
})

test('a queued legacy source bypasses warm poster and rating and waits for background quota', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const { recoverMovieSynopsisSources, reportMovieSynopses } = await import('../src/movie-synopsis-recovery.js')
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity,
      synopsis_issue, synopsis_recovery_status)
    VALUES ('a', 'tt0000001', 'Title', 2010, ARRAY['drama'], 'known', 'missing-source', 'eligible');
    INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
      VALUES ('a', 'tt0000001', 'https://image.reeldb.io/tt0000001.jpg', 8.2);
    INSERT INTO film_app.reeldb_requests (requested_at)
      SELECT now() - interval '1 hour' FROM generate_series(1, 900)`)
  await recoverMovieSynopsisSources(owner, { apply: true, limit: 20 })
  let requests = 0
  const store = new MovieMetadataStore(runtime, 'test-reeldb', async input => {
    requests++
    const imdb = new URL(String(input)).searchParams.get('imdb')
    return Response.json({ ids: { imdb }, type: 'movie', description: 'A new source.' })
  })
  store.onModuleInit()
  try {
    await delay(50)
    assert.equal(requests, 0)
    assert.equal((await reportMovieSynopses(runtime)).recovery['waiting-for-source'], 1)
    await owner.query("UPDATE film_app.reeldb_requests SET requested_at = now() - interval '25 hours'")
    store.wake()
    for (let attempt = 0; attempt < 50; attempt++) {
      if ((await reportMovieSynopses(runtime)).recoveryPilot.ready) break
      await delay(10)
    }
    const { recoveryPilot } = await reportMovieSynopses(runtime)
    assert.deepEqual(recoveryPilot, { selected: 1, resolved: 1, usableSources: 1, ready: true })
    assert.equal(requests, 1)
  } finally {
    await store.onModuleDestroy()
    await owner.query('TRUNCATE film_app.reeldb_requests')
  }
})

test('produces read-only quality findings and ignores stale evidence for a changed IMDb identity', async () => {
  const { readMovieCatalogQuality, saveCatalogEvidence } = await import('../src/movie-catalog-quality.js')
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, duration)
    VALUES ('a', 'tt0000001', 'Missing runtime', 2010, ARRAY['drama'], 'known', NULL),
      ('b', 'tt0000002', 'Matched', 2011, ARRAY['drama', 'comedy'], 'known', 102),
      ('c', 'tt0000003', 'Changed', 2012, ARRAY['animation'], 'known', 90)`)
  await saveCatalogEvidence(runtime, 'a', 'tt0000001', { genres: ['animation'], duration: 97 })
  await saveCatalogEvidence(runtime, 'a', 'tt0000001', { genres: null, duration: null })
  await saveCatalogEvidence(runtime, 'b', 'tt0000002', { genres: ['comedy', 'drama'], duration: 102 })
  await saveCatalogEvidence(runtime, 'c', 'tt0000003', { genres: ['animation'], duration: 88 })
  await owner.query("UPDATE film_app.movie_catalog SET imdb_id = 'tt0000004' WHERE id = 'c'")
  await saveCatalogEvidence(runtime, 'c', 'tt0000003', { genres: ['drama'], duration: 110 })
  const report = await readMovieCatalogQuality(runtime)
  assert.deepEqual(report.missingDuration.map(row => row.imdb_id), ['tt0000001'])
  assert.deepEqual(report.genreDisagreements.map(row => [row.imdb_id, row.catalogOnly, row.evidenceOnly]),
    [['tt0000001', ['drama'], ['animation']]])
  assert.deepEqual(report.manualReview.map(row => row.imdb_id), ['tt0000001', 'tt0000004'])
  const { rows } = await owner.query('SELECT imdb_id, genres, duration FROM film_app.movie_catalog ORDER BY id')
  assert.deepEqual(rows, [
    { imdb_id: 'tt0000001', genres: ['drama'], duration: null },
    { imdb_id: 'tt0000002', genres: ['drama', 'comedy'], duration: 102 },
    { imdb_id: 'tt0000004', genres: ['animation'], duration: 90 },
  ])
})
