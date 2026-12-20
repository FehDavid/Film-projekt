import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import type { INestApplication } from '@nestjs/common'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { stopTestPostgres } from './stop-test-postgres.js'

const publicOrigin = 'http://127.0.0.1:5173'
const apiKey = 'test-reeldb'
let cluster: EmbeddedPostgres | undefined
let workingDir: string | undefined
let owner: Pool
let runtime: Pool
let runtimeUrl: string
let app: INestApplication | undefined
let baseUrl: string

before(async () => {
  const { createApp } = await import('../src/app.js')
  const port = await availablePort()
  workingDir = await mkdtemp(join(tmpdir(), 'film-metadata-'))
  const password = randomBytes(32).toString('hex')
  const ownerUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  runtimeUrl = `postgresql://film_app_runtime:${randomBytes(32).toString('hex')}@127.0.0.1:${port}/postgres`
  cluster = new EmbeddedPostgres({
    databaseDir: join(workingDir, 'data'),
    port,
    password,
    persistent: false,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8'],
    postgresFlags: ['-h', '127.0.0.1'],
    onLog: () => {},
  })
  await cluster.initialise()
  await cluster.start()
  execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
    env: { ...process.env, MIGRATION_DATABASE_URL: ownerUrl, DATABASE_URL: runtimeUrl, DATABASE_SSL_CA: '' },
  })
  owner = new Pool({ connectionString: ownerUrl })
  runtime = new Pool({ connectionString: runtimeUrl })
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity)
    VALUES ('arrival', 'tt2543164', 'Arrival', 2016, ARRAY['scifi'], 'known'),
      ('inception', 'tt1375666', 'Inception', 2010, ARRAY['scifi'], 'known'),
      ('the-matrix', 'tt0133093', 'The Matrix', 1999, ARRAY['scifi'], 'known')`)
  app = await createApp({ pool: runtime, publicOrigin })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(async () => {
  await owner.query('DELETE FROM film_app.movie_metadata')
  await owner.query(`TRUNCATE film_app.movie_metadata_jobs, film_app.reeldb_requests;
    DELETE FROM film_app.movie_catalog_evidence;
    UPDATE film_app.movie_catalog SET synopsis_source = NULL, synopsis_issue = NULL,
      synopsis_recovery_status = NULL, synopsis_recovery_pilot = false;
    UPDATE film_app.reeldb_request_gate SET cooldown_until = '-infinity'`)
})

after(async () => {
  await app?.close()
  await runtime?.end()
  await owner?.end()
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

async function requestMetadata(ids: readonly string[] = ['arrival', 'inception', 'the-matrix']) {
  const response = await fetch(`${baseUrl}/api/movies/metadata?${new URLSearchParams({ ids: ids.join(',') })}`)
  assert.equal(response.status, 200)
  return response.json()
}

test('an idle day scans the catalog once at startup and 96 times on schedule', async context => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const scans: number[] = []
  let checks = 0
  const client = Object.assign(new EventEmitter(), { query: async () => ({ rows: [] }), release() {} })
  const pool = {
    query: async () => { scans.push(Date.now()) },
    connect: async () => { checks++; return client },
  } as unknown as Pool
  const store = new MovieMetadataStore(pool, apiKey, async () => assert.fail(), true)
  store.onModuleInit()
  try {
    await setImmediate()
    for (let i = 0; i < 2880; i++) {
      context.mock.timers.tick(30_000)
      await setImmediate()
    }
    context.diagnostic(`24h after startup: ${scans.length - 1} full scans, ${checks - 1} queue checks`)
    assert.equal(checks, 2881)
    assert.equal(scans.length, 97)
    assert.deepEqual(scans, Array.from({ length: 97 }, (_, i) => i * 900_000))
  } finally {
    await store.onModuleDestroy()
  }
  context.mock.timers.tick(900_000)
  await setImmediate()
  assert.equal(checks, 2881)
  assert.equal(scans.length, 97)
})

test('a long job wait and early wakes never postpone the catalog deadline', async context => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 })
  const scans: number[] = []
  const client = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [{ wait_ms: 3_600_000 }] }), release() {},
  })
  const pool = {
    query: async () => { scans.push(Date.now()) },
    connect: async () => client,
  } as unknown as Pool
  const store = new MovieMetadataStore(pool, apiKey, async () => assert.fail(), true)
  store.onModuleInit()
  try {
    await setImmediate()
    context.mock.timers.tick(899_999)
    for (let i = 0; i < 100; i++) store.wake()
    await setImmediate()
    assert.deepEqual(scans, [0])
    context.mock.timers.tick(1)
    await setImmediate()
    assert.deepEqual(scans, [0, 900_000])
  } finally {
    await store.onModuleDestroy()
  }
})

test('a continuously busy metadata queue runs a due scan between lookups', async context => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  context.mock.timers.enable({ apis: ['Date'], now: 0 })
  const lookupsAtScan: number[] = []
  let lookups = 0
  const pool = {
    query: (sql: string, values: unknown[]) => {
      lookupsAtScan.push(lookups)
      return runtime.query(sql, values)
    },
    connect: () => runtime.connect(),
  } as unknown as Pool
  const store = new MovieMetadataStore(pool, apiKey, async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')!
    if (++lookups === 1) context.mock.timers.tick(900_000)
    return Response.json({ ids: { imdb }, type: 'movie' })
  }, true)
  store.onModuleInit()
  try {
    await eventually(async () => lookups === 3)
    assert.deepEqual(lookupsAtScan, [0, 1])
  } finally {
    await store.onModuleDestroy()
  }
})

test('metadata worker retries failed prefills every ten seconds despite repeated wakes', async context => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const stop = Promise.withResolvers<void>()
  let attempts = 0
  const pool = { query: async () => {
    // Bound a regression that would otherwise retry forever without yielding.
    if (++attempts >= 6) return stop.promise
    throw new Error('prefill unavailable')
  } } as unknown as Pool
  const store = new MovieMetadataStore(pool, apiKey, async () => assert.fail(), true)
  store.onModuleInit()
  try {
    await setImmediate()
    assert.equal(attempts, 1)
    for (const expected of [1, 2]) {
      context.mock.timers.tick(5000)
      for (let i = 0; i < 100; i++) store.wake()
      await setImmediate()
      context.mock.timers.tick(4999)
      await setImmediate()
      assert.equal(attempts, expected)
      context.mock.timers.tick(1)
      await setImmediate()
      assert.equal(attempts, expected + 1)
    }
  } finally {
    const done = store.onModuleDestroy()
    stop.resolve()
    await done
  }
  store.wake()
  context.mock.timers.tick(60_000)
  await setImmediate()
  assert.equal(attempts, 3)
})

test('metadata worker coalesces wakes during a failed claim and drains the queue after recovery', async context => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const failed = Promise.withResolvers<never>()
  let claims = 0
  const pool = { connect: () => ++claims === 1 ? failed.promise : runtime.connect() } as unknown as Pool
  const requests: string[] = []
  const store = new MovieMetadataStore(pool, apiKey, async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')!
    requests.push(imdb)
    return Response.json({ ids: { imdb }, type: 'movie' })
  })
  await store.enqueue(runtime, ['arrival'])
  context.mock.timers.enable({ apis: ['setTimeout'] })
  store.onModuleInit()
  try {
    for (let i = 0; i < 100; i++) store.wake()
    failed.reject(new Error('checkout failed'))
    await setImmediate()
    context.mock.timers.tick(9999)
    store.wake()
    await setImmediate()
    assert.equal(claims, 1)
    assert.equal(requests.length, 0)
    context.mock.timers.tick(1)
    context.mock.timers.reset()
    await eventually(async () => (await owner.query('SELECT 1 FROM film_app.movie_metadata_jobs')).rowCount === 0)
    assert.deepEqual(requests, ['tt2543164'])
  } finally {
    await store.onModuleDestroy()
  }
})

test('metadata worker coalesces wakes during an empty claim and can interrupt normal idle waits', async context => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const ready = Promise.withResolvers<void>()
  let checks = 0
  const client = Object.assign(new EventEmitter(), { query: async () => ({ rows: [] }), release() {} })
  const pool = {
    query: async () => {},
    connect: async () => {
      if (++checks === 1) await ready.promise
      return client
    },
  } as unknown as Pool
  const store = new MovieMetadataStore(pool, apiKey, async () => assert.fail(), true)
  store.onModuleInit()
  try {
    await setImmediate()
    for (let i = 0; i < 100; i++) store.wake()
    assert.equal(checks, 1)
    ready.resolve()
    await setImmediate()
    assert.equal(checks, 2)
    context.mock.timers.tick(1000)
    store.wake()
    await setImmediate()
    assert.equal(checks, 3)
    context.mock.timers.tick(29_999)
    await setImmediate()
    assert.equal(checks, 3)
    context.mock.timers.tick(1)
    await setImmediate()
    assert.equal(checks, 4)
  } finally {
    ready.resolve()
    await store.onModuleDestroy()
  }
})

test('metadata worker processes new jobs during a lookup without starting a parallel lookup', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const finish = Promise.withResolvers<void>()
  const requests: string[] = []
  const store = new MovieMetadataStore(runtime, apiKey, async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')!
    requests.push(imdb)
    await finish.promise
    return Response.json({ ids: { imdb }, type: 'movie' })
  })
  await store.enqueue(runtime, ['arrival'])
  store.onModuleInit()
  try {
    await eventually(async () => requests.length === 1)
    await store.enqueue(runtime, ['inception'])
    for (let i = 0; i < 100; i++) store.wake()
    await setImmediate()
    assert.deepEqual(requests, ['tt2543164'])
    finish.resolve()
    await eventually(async () => (await owner.query('SELECT 1 FROM film_app.movie_metadata_jobs')).rowCount === 0)
    assert.deepEqual(requests, ['tt2543164', 'tt1375666'])
  } finally {
    finish.resolve()
    await store.onModuleDestroy()
  }
})

test('metadata worker shutdown aborts HTTP and waits for the active lookup without starting another', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const finish = Promise.withResolvers<void>()
  let signal: AbortSignal | undefined
  let requests = 0
  const store = new MovieMetadataStore(runtime, apiKey, async (_url, options) => {
    requests++
    signal = options!.signal!
    await finish.promise
    return new Response(null, { status: 503 })
  })
  await store.enqueue(runtime, ['arrival', 'inception'])
  store.onModuleInit()
  try {
    await eventually(async () => Boolean(signal))
    store.wake()
    let stopped = false
    const done = store.onModuleDestroy().then(() => { stopped = true })
    await setImmediate()
    assert(signal?.aborted)
    assert.equal(stopped, false)
    finish.resolve()
    await done
    store.wake()
    await setImmediate()
    assert.equal(requests, 1)
    assert.equal((await owner.query('SELECT 1 FROM film_app.movie_metadata_jobs WHERE attempts > 0')).rowCount, 0)
  } finally {
    finish.resolve()
    await store.onModuleDestroy()
  }
})

test('metadata worker stays inactive without a ReelDB key', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  let operations = 0
  const count = async () => { operations++; throw new Error('unexpected operation') }
  const pool = { query: count, connect: count } as unknown as Pool
  const store = new MovieMetadataStore(pool, undefined, count, true)
  store.onModuleInit()
  store.wake()
  await store.onModuleDestroy()
  assert.equal(operations, 0)
})

test('prefills the catalog while prioritizing round titles and collecting synopsis sources', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const requests: string[] = []
  const store = new MovieMetadataStore(runtime, apiKey, async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')!
    requests.push(imdb)
    return Response.json({ ids: { imdb }, type: 'movie', plot: imdb === 'tt0133093' ? 'A hacker meets a stranger.' : null })
  }, true)
  await owner.query(`UPDATE film_app.movie_catalog SET synopsis_recovery_status = 'queued', synopsis_recovery_pilot = true
    WHERE id = 'inception'`)
  await store.enqueue(runtime, ['the-matrix'])
  store.onModuleInit()
  try {
    await eventually(async () => (await owner.query('SELECT 1 FROM film_app.movie_metadata')).rowCount === 3)
    assert.deepEqual(requests, ['tt0133093', 'tt1375666', 'tt2543164'])
    const { rows } = await owner.query('SELECT synopsis_source, synopsis_issue FROM film_app.movie_catalog ORDER BY id')
    assert.deepEqual(rows, [
      { synopsis_source: null, synopsis_issue: 'missing-source' },
      { synopsis_source: null, synopsis_issue: 'missing-source' },
      { synopsis_source: 'A hacker meets a stranger.', synopsis_issue: null },
    ])
  } finally {
    await store.onModuleDestroy()
  }
})

test('previews exact active metadata gaps and applies only fields still missing', async () => {
  const { previewMissingMovieMetadata, applyMissingMovieMetadata } = await import('../src/movie-metadata-fill.js')
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('arrival', 'tt2543164', 7.9);
    INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity, catalog_active)
    VALUES ('archived-fixture', 'tt1000000', 'Archived fixture', 1990, ARRAY['drama'], 'known', false)`)
  try {
    const preview = await previewMissingMovieMetadata(runtime, ['tt2543164', 'tt1375666', 'tt1000000', 'tt0133093'], apiKey,
      async input => {
        const imdb = new URL(String(input)).searchParams.get('imdb')
        assert.notEqual(imdb, 'tt1000000')
        if (imdb === 'tt1375666') return Response.json({ ids: { imdb }, type: 'series', ratings: { imdb: { rating: 7.1 } } })
        if (imdb === 'tt0133093') return Response.json({ ids: { imdb }, type: 'movie', poster: 'invalid' })
        return Response.json({ ids: { imdb }, type: 'movie', poster: 'https://image.tmdb.org/t/p/original/arrival.jpg',
          ratings: { imdb: { rating: 9.1 } }, plot: 'Unneeded source text.' })
      })
    assert.deepEqual(preview.entries.map(({ imdbId, outcome, proposed, invalidFields }) => ({ imdbId, outcome, proposed, invalidFields })), [
      { imdbId: 'tt2543164', outcome: 'available', proposed: { posterUrl: 'https://image.tmdb.org/t/p/w500/arrival.jpg', imdbRating: null },
        invalidFields: [] },
      { imdbId: 'tt1375666', outcome: 'invalid-title', proposed: null, invalidFields: [] },
      { imdbId: 'tt1000000', outcome: 'inactive-or-missing', proposed: null, invalidFields: [] },
      { imdbId: 'tt0133093', outcome: 'no-values', proposed: null, invalidFields: ['poster'] },
    ])
    assert.deepEqual(await requestMetadata(), { arrival: { posterUrl: null, imdbRating: 7.9 } })
    const { rows: [{ count: booked }] } = await owner.query('SELECT count(*)::int AS count FROM film_app.reeldb_requests')
    assert.equal(booked, 3)

    await assert.rejects(applyMissingMovieMetadata(owner, preview, async () => {
      throw new Error('test backup failure')
    }), /test backup failure/)
    assert.deepEqual(await requestMetadata(), { arrival: { posterUrl: null, imdbRating: 7.9 } })

    const { written } = await applyMissingMovieMetadata(owner, preview, async rows => {
      assert.equal(rows.length, 1)
      const { updatedAt, ...record } = rows[0]
      assert.ok(updatedAt instanceof Date)
      assert.deepEqual(record, { movieId: 'arrival', imdbId: 'tt2543164',
        previous: { posterUrl: null, imdbRating: 7.9 } })
    })
    assert.equal(written, 1)
    assert.deepEqual(await requestMetadata(), {
      arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/arrival.jpg', imdbRating: 7.9 },
    })
    await owner.query(`UPDATE film_app.movie_metadata SET poster_url = 'https://image.reeldb.io/tt2543164.jpg' WHERE movie_id = 'arrival'`)
    assert.equal((await applyMissingMovieMetadata(owner, preview, async () => {})).written, 0)
    assert.deepEqual(await requestMetadata(), { arrival: { posterUrl: 'https://image.reeldb.io/tt2543164.jpg', imdbRating: 7.9 } })
  } finally {
    await owner.query("DELETE FROM film_app.movie_catalog WHERE id = 'archived-fixture'")
  }
})

test('targeted metadata preview applies the shared ReelDB cooldown before the next request', async () => {
  const { previewMissingMovieMetadata } = await import('../src/movie-metadata-fill.js')
  const preview = await previewMissingMovieMetadata(runtime, ['tt2543164', 'tt1375666'], apiKey,
    async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
  assert.deepEqual(preview.entries.map(({ outcome }) => outcome), ['request-error', 'quota-blocked'])
  assert.equal(preview.entries[0].httpStatus, 429)
  assert.ok(preview.entries[1].waitMs! > 0 && preview.entries[1].waitMs! <= 60_000)
  const { rows: [{ count }] } = await owner.query('SELECT count(*)::int AS count FROM film_app.reeldb_requests')
  assert.equal(count, 1)
})

test('metadata approval fills 42 gaps in one write, preserves concurrent values and skips a repeat', async t => {
  const { applyMissingMovieMetadata } = await import('../src/movie-metadata-fill.js')
  const entries = Array.from({ length: 42 }, (_, i) => {
    const imdbId = 'tt' + (8000000 + i)
    return {
      movieId: 'batch-' + i, imdbId, outcome: 'available', stored: { posterUrl: null, imdbRating: null },
      proposed: { posterUrl: `https://image.reeldb.io/${imdbId}.jpg`, imdbRating: 7.5 },
    }
  })
  const preview = { version: 1, source: 'ReelDB', entries }
  await owner.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, genres, familiarity)
    SELECT 'batch-' || i, 'tt' || (8000000 + i), 'Batch ' || i, 2001, ARRAY['drama'], 'known'
    FROM generate_series(0, 41) AS i`)
  t.after(async () => {
    await owner.query("DELETE FROM film_app.movie_catalog WHERE id LIKE 'batch-%'")
  })
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('batch-0', 'tt8000000', 8.1)`)
  const client = await owner.connect()
  const query = t.mock.method(client, 'query')
  client.release()
  const writes = () => query.mock.calls.filter(call =>
    /INSERT INTO film_app\.movie_metadata\b/i.test(String(call.arguments[0]))).length
  assert.deepEqual(await applyMissingMovieMetadata(owner, preview, async rows => {
    assert.equal(rows.length, 42)
    assert.deepEqual(rows[0].previous, { posterUrl: null, imdbRating: 8.1 })
    assert.equal(rows[1].previous, null)
  }), { written: 42 })
  assert.equal(writes(), 1)
  const { rows } = await owner.query(`SELECT poster_url, imdb_rating::float8 AS rating
    FROM film_app.movie_metadata ORDER BY imdb_id`)
  assert.deepEqual(rows, entries.map(({ proposed }, i) => ({ poster_url: proposed.posterUrl, rating: i ? 7.5 : 8.1 })))
  assert.deepEqual(await applyMissingMovieMetadata(owner, preview, async rows => {
    assert.deepEqual(rows, [])
  }), { written: 0 })
  assert.equal(writes(), 1)
})

test('a partial metadata write rolls back before saving the backup', async t => {
  const { applyMissingMovieMetadata } = await import('../src/movie-metadata-fill.js')
  const entries = [['arrival', 'tt2543164'], ['inception', 'tt1375666']].map(([movieId, imdbId]) => ({
    movieId, imdbId, outcome: 'available', stored: { posterUrl: null, imdbRating: null },
    proposed: { posterUrl: null, imdbRating: 7.5 },
  }))
  await owner.query(`CREATE FUNCTION skip_inception() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RETURN NULL; END $$;
    CREATE TRIGGER skip_inception BEFORE INSERT ON film_app.movie_metadata
    FOR EACH ROW WHEN (NEW.movie_id = 'inception') EXECUTE FUNCTION skip_inception()`)
  t.after(async () => {
    await owner.query('DROP TRIGGER skip_inception ON film_app.movie_metadata; DROP FUNCTION skip_inception()')
  })
  await assert.rejects(applyMissingMovieMetadata(owner, { version: 1, source: 'ReelDB', entries },
    async () => assert.fail('partial write must not produce a backup')), /metadata row count/i)
  assert.deepEqual(await requestMetadata(), {})
})

test('metadata approval rejects a stale catalog identity and a malformed poster', async () => {
  const { previewMissingMovieMetadata, applyMissingMovieMetadata } = await import('../src/movie-metadata-fill.js')
  const preview = await previewMissingMovieMetadata(runtime, ['tt2543164'], apiKey, async () =>
    Response.json({ ids: { imdb: 'tt2543164' }, type: 'movie', poster: 'https://image.reeldb.io/tt2543164.jpg' }))
  const invalid = structuredClone(preview)
  invalid.entries[0].proposed!.posterUrl = 'https://image.reeldb.io/tt9999999.jpg'
  await assert.rejects(applyMissingMovieMetadata(owner, invalid, async () => {}), /Invalid metadata preview/)
  await owner.query("UPDATE film_app.movie_catalog SET catalog_active = false WHERE id = 'arrival'")
  try {
    await assert.rejects(applyMissingMovieMetadata(owner, preview, async () => {}), /Catalog identity changed/)
    assert.deepEqual(await requestMetadata(), {})
  } finally {
    await owner.query("UPDATE film_app.movie_catalog SET catalog_active = true WHERE id = 'arrival'")
  }
  await owner.query("INSERT INTO film_app.movie_metadata (movie_id, imdb_id) VALUES ('arrival', 'tt9999999')")
  await assert.rejects(applyMissingMovieMetadata(owner, preview, async () => assert.fail('wrong IMDb identity')),
    /Catalog identity changed/)
  const { rows } = await owner.query("SELECT imdb_id, poster_url FROM film_app.movie_metadata WHERE movie_id = 'arrival'")
  assert.deepEqual(rows, [{ imdb_id: 'tt9999999', poster_url: null }])
})

test('previews the stored rating precision and rejects an unrounded approval', async () => {
  const { previewMissingMovieMetadata, applyMissingMovieMetadata } = await import('../src/movie-metadata-fill.js')
  const preview = await previewMissingMovieMetadata(runtime, ['tt2543164'], apiKey, async () =>
    Response.json({ ids: { imdb: 'tt2543164' }, type: 'movie', ratings: { imdb: { rating: 1.15 } } }))
  const unrounded = structuredClone(preview)
  unrounded.entries[0].proposed!.imdbRating = 1.15
  await assert.rejects(applyMissingMovieMetadata(owner, unrounded, async () => {}), /Invalid metadata preview/)
  assert.equal(preview.entries[0].proposed?.imdbRating, 1.2)
  assert.equal((await applyMissingMovieMetadata(owner, preview, async () => {})).written, 1)
  assert.deepEqual(await requestMetadata(), { arrival: { posterUrl: null, imdbRating: 1.2 } })
})

test('metadata CLI validates its output before spending quota and removes a failed empty preview', async () => {
  const existing = join(workingDir!, 'existing-metadata.json')
  const failed = join(workingDir!, 'failed-metadata.json')
  await writeFile(existing, 'original')
  const mockFetch = `data:text/javascript,${encodeURIComponent("globalThis.fetch = async () => new Response(null, { status: 404 })")}`
  const run = (output: string, imdb: string) => spawnSync(process.execPath, [
    '--import', 'tsx', '--import', mockFetch, 'server/scripts/fill-movie-metadata.ts', '--dry-run', '--output', output, '--imdb', imdb,
  ], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: runtimeUrl, DATABASE_SSL_CA: '', REELDB_API_KEY: apiKey, TSX_TSCONFIG_PATH: 'server/tsconfig.json' },
  })

  const result = run(existing, 'tt2543164')
  assert.equal(result.status, 1, result.stderr)
  assert.equal(await readFile(existing, 'utf8'), 'original')
  const unwritable = run(join(workingDir!, 'missing-output-directory', 'metadata.json'), 'tt2543164')
  assert.equal(unwritable.status, 1, unwritable.stderr)
  const { rows: [{ count }] } = await owner.query('SELECT count(*)::int AS count FROM film_app.reeldb_requests')
  assert.equal(count, 0)

  const invalid = run(failed, 'invalid-id')
  assert.equal(invalid.status, 1, invalid.stderr)
  assert.match(invalid.stderr, /unique IMDb title IDs/)
  await assert.rejects(stat(failed), { code: 'ENOENT' })
})

test('a round-only worker serves cached background titles and processes only round jobs', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('arrival', 'tt2543164', 8.2);
    INSERT INTO film_app.movie_metadata_jobs (movie_id, round_priority)
    VALUES ('arrival', false), ('inception', false), ('the-matrix', true)`)
  const requests: string[] = []
  const store = new MovieMetadataStore(runtime, apiKey, async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')!
    requests.push(imdb)
    return Response.json({ ids: { imdb }, type: 'movie', ratings: { imdb: { rating: 8.5 } } })
  }, false, true)

  assert.deepEqual(await store.list(['arrival', 'inception', 'the-matrix']), {
    arrival: { posterUrl: null, imdbRating: 8.2 },
    'the-matrix': { posterUrl: null, imdbRating: null, pending: true },
  })
  store.onModuleInit()
  try {
    await eventually(async () => (await store.list(['the-matrix']))['the-matrix']?.imdbRating === 8.5)
    await delay(50)
    assert.deepEqual(requests, ['tt0133093'])
    const { rows } = await owner.query('SELECT movie_id FROM film_app.movie_metadata_jobs ORDER BY movie_id')
    assert.deepEqual(rows.map(row => row.movie_id), ['arrival', 'inception'])
  } finally {
    await store.onModuleDestroy()
  }
})

test('recovers a synopsis source independently of malformed ratings and posters', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  await owner.query("UPDATE film_app.movie_catalog SET synopsis_issue = 'missing-source' WHERE id = 'arrival'")
  const store = new MovieMetadataStore(runtime, apiKey, async () => Response.json({
    ids: { imdb: 'tt2543164' }, type: 'movie', description: 'An unknown signal arrives.', poster: 42,
    ratings: { imdb: { rating: 'invalid' } },
  }))
  await store.enqueue(runtime, ['arrival'])
  store.onModuleInit()
  try {
    await eventually(async () => (await owner.query("SELECT synopsis_source FROM film_app.movie_catalog WHERE id = 'arrival'")).rows[0].synopsis_source !== null)
    assert.deepEqual((await owner.query("SELECT synopsis_source, synopsis_issue FROM film_app.movie_catalog WHERE id = 'arrival'")).rows[0],
      { synopsis_source: 'An unknown signal arrives.', synopsis_issue: null })
    assert.equal((await owner.query("SELECT attempts FROM film_app.movie_metadata_jobs WHERE movie_id = 'arrival'")).rows[0].attempts, 1)
  } finally {
    await store.onModuleDestroy()
  }
})

test('processes queued source recovery for an already cached title and records verifiable genre evidence', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const { readMovieCatalogQuality } = await import('../src/movie-catalog-quality.js')
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('arrival', 'tt2543164', 8.2);
    UPDATE film_app.movie_catalog SET synopsis_recovery_status = 'queued' WHERE id = 'arrival';
    INSERT INTO film_app.movie_metadata_jobs (movie_id) VALUES ('arrival')`)
  const store = new MovieMetadataStore(runtime, apiKey, async () => Response.json({
    ids: { imdb: 'tt2543164' }, type: 'movie', description: 'A fictional animated story.',
    genres: ['Science Fiction', 'Animation'], runtime: 95,
  }))
  store.onModuleInit()
  try {
    await eventually(async () => (await owner.query("SELECT synopsis_source FROM film_app.movie_catalog WHERE id = 'arrival'")).rows[0].synopsis_source !== null)
    const report = await readMovieCatalogQuality(runtime)
    assert.deepEqual(report.genreDisagreements.map(movie => movie.evidenceOnly), [['animation']])
    assert.equal(report.missingDuration.find(movie => movie.imdb_id === 'tt2543164')?.evidenceMinutes, 95)
    assert.equal((await requestMetadata(['arrival'])).arrival.imdbRating, 8.2)
  } finally {
    await store.onModuleDestroy()
  }
})

test('exhausted background quota does not hide round retries or expiring leases', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  await owner.query(`INSERT INTO film_app.reeldb_requests (requested_at)
    SELECT now() - interval '1 hour' FROM generate_series(1, 900)`)
  await owner.query(`INSERT INTO film_app.movie_metadata_jobs
      (movie_id, round_priority, attempts, available_at, lease_token, leased_until) VALUES
    ('the-matrix', false, 0, now(), NULL, NULL),
    ('arrival', true, 1, now() + interval '300 milliseconds', NULL, NULL),
    ('inception', true, 0, now(), gen_random_uuid(), now() + interval '600 milliseconds')`)
  const requests: string[] = []
  const store = new MovieMetadataStore(runtime, apiKey, async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')!
    requests.push(imdb)
    return Response.json({ ids: { imdb }, type: 'movie' })
  }, true)
  store.onModuleInit()
  try {
    await eventually(async () => (await owner.query(
      'SELECT 1 FROM film_app.movie_metadata_jobs WHERE round_priority')).rowCount === 0)
    assert.deepEqual(requests, ['tt2543164', 'tt1375666'])
    assert.equal((await owner.query('SELECT 1 FROM film_app.reeldb_requests')).rowCount, 902)
  } finally {
    await store.onModuleDestroy()
  }
})

for (const [limit, age] of [[40, '1 second'], [900, '1 hour']] as const) {
  test(`reserves ReelDB capacity for rounds at the ${limit}-request background threshold`, async () => {
    const { MovieMetadataStore } = await import('../src/movie-metadata.js')
    await owner.query(`INSERT INTO film_app.reeldb_requests (requested_at)
      SELECT now() - $2::interval FROM generate_series(1, $1::int)`, [limit, age])
    const requests: string[] = []
    const store = new MovieMetadataStore(runtime, apiKey, async input => {
      const imdb = new URL(String(input)).searchParams.get('imdb')!
      requests.push(imdb)
      return Response.json({ ids: { imdb }, type: 'movie', ratings: { imdb: { rating: 8.5 } } })
    }, true)
    store.onModuleInit()
    try {
      await eventually(async () => (await owner.query('SELECT 1 FROM film_app.movie_metadata_jobs')).rowCount === 3)
      await delay(25)
      assert.deepEqual(requests, [])
      await store.enqueue(runtime, ['the-matrix'])
      store.wake()
      await eventually(async () => (await requestMetadata(['the-matrix']))['the-matrix']?.imdbRating === 8.5)
      assert.deepEqual(requests, ['tt0133093'])
    } finally {
      await store.onModuleDestroy()
    }
  })
}

test('publishes only short synopses approved by the independent check', async () => {
  const { generateSynopsis } = await import('../src/movie-synopsis.js')
  const movie = { imdb_id: 'tt0133093', title: 'The Matrix', year: 1999, synopsis_source: 'A hacker meets a stranger.' }
  const config = { apiKey: 'test', model: 'test' }
  const signal = new AbortController().signal
  const draft = 'Egy hacker találkozik egy idegennel.'
  const mock = (outputs: string[]) => async () =>
    Response.json({ status: 'completed', output: [{ content: [{ type: 'output_text', text: outputs.shift() }] }] })
  assert.equal(await generateSynopsis(movie, config, signal, mock([draft, 'PASS'])), draft)
  assert.equal(await generateSynopsis(movie, config, signal, mock([draft, 'FAIL'])), null)
  assert.equal(await generateSynopsis(movie, config, signal, mock(['SKIP'])), null)
})

test('exposes cached TMDB and ReelDB poster URLs and numeric ratings on a public route', async () => {
  assert.deepEqual(await requestMetadata(), {})
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
    VALUES ('arrival', 'tt2543164', 'https://image.tmdb.org/t/p/w500/arrival.jpg', 7.9),
           ('inception', 'tt1375666', 'https://image.reeldb.io/tt1375666.jpg', 8.8)`)
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/arrival.jpg', imdbRating: 7.9 },
    inception: { posterUrl: 'https://image.reeldb.io/tt1375666.jpg', imdbRating: 8.8 },
  })
})

test('exposes only the requested cached titles and validates the bounded ID list', async () => {
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('arrival', 'tt2543164', 7.9), ('inception', 'tt1375666', 8.8)`)
  assert.deepEqual(await requestMetadata(['arrival', 'unknown', 'arrival']), {
    arrival: { posterUrl: null, imdbRating: 7.9 },
  })
  const endpoint = `${baseUrl}/api/movies/metadata`
  assert.deepEqual(await (await fetch(endpoint)).json(), {})
  for (const query of ['ids=', 'ids=../arrival', 'ids=arrival,,inception', 'ids=arrival&ids=inception',
    `ids=${Array.from({ length: 11 }, (_, index) => `title-${index}`).join(',')}`]) {
    assert.equal((await fetch(`${endpoint}?${query}`)).status, 400, query)
  }
  assert.deepEqual(await requestMetadata(['the-matrix']), {})
  assert.equal((await owner.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 0)
})

test('serves cached metadata for a legacy title before its catalog row is imported', async () => {
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('legacy-title', 'tt9000001', 7.5)`)
  assert.deepEqual(await requestMetadata(['legacy-title']), {
    'legacy-title': { posterUrl: null, imdbRating: 7.5 },
  })
})

test('serves cached values without reporting pending lookups when ReelDB is disabled', async () => {
  await owner.query(`INSERT INTO film_app.movie_metadata_jobs (movie_id) VALUES ('arrival'), ('inception');
    INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating)
    VALUES ('arrival', 'tt2543164', 7.9)`)
  assert.deepEqual(await requestMetadata(['arrival', 'inception']), {
    arrival: { posterUrl: null, imdbRating: 7.9 },
  })
})

async function eventually(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return
    await delay(20)
  }
  assert.fail('The metadata result did not appear.')
}

test('queues only the selected missing and stale catalog titles and deduplicates pending work', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const seen: (string | null)[] = []
  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    seen.push(imdb)
    if (imdb === 'tt0133093') return new Response(null, { status: 404 })
    return Response.json({ ids: { imdb }, type: 'movie', ratings: { imdb: { rating: 7.9 } } })
  }
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating, updated_at)
    VALUES ('arrival', 'tt2543164', 'https://image.tmdb.org/t/p/w500/old.jpg', 7.8, now() - interval '31 days'),
           ('inception', 'tt1375666', null, 8.8, now())`)
  const store = new MovieMetadataStore(runtime, apiKey, fetcher)
  await Promise.all([
    store.enqueue(runtime, ['arrival', 'inception', 'the-matrix', 'unknown']),
    store.enqueue(runtime, ['arrival', 'the-matrix']),
  ])
  assert.deepEqual(await store.list(['arrival', 'inception', 'the-matrix']), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/old.jpg', imdbRating: 7.8, pending: true },
    inception: { posterUrl: null, imdbRating: 8.8 },
    'the-matrix': { posterUrl: null, imdbRating: null, pending: true },
  })
  store.onModuleInit()
  try {
    await eventually(async () => {
      const result = await requestMetadata()
      return result.arrival?.imdbRating === 7.9 && result['the-matrix']?.pending === undefined && 'the-matrix' in result
    })
    assert.deepEqual(await requestMetadata(), {
      arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/old.jpg', imdbRating: 7.9 },
      inception: { posterUrl: null, imdbRating: 8.8 },
      'the-matrix': { posterUrl: null, imdbRating: null },
    })
    assert.deepEqual(seen.sort(), ['tt0133093', 'tt2543164'])
    await store.enqueue(runtime, ['arrival', 'inception', 'the-matrix'])
    assert.equal((await owner.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 0)
  } finally {
    await store.onModuleDestroy()
  }
})

test('honors Retry-After across workers while serving pending and cached values', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const seen: string[] = []
  const fetcher: typeof fetch = async input => {
    seen.push(String(input))
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
  }
  const first = new MovieMetadataStore(runtime, apiKey, fetcher)
  const second = new MovieMetadataStore(runtime, apiKey, fetcher)
  await first.enqueue(runtime, ['arrival'])
  first.onModuleInit()
  try {
    await eventually(async () => {
      const { rows: [gate] } = await owner.query(`SELECT cooldown_until >= now() + interval '110 seconds' AS cooling
        FROM film_app.reeldb_request_gate`)
      return gate.cooling
    })
    await second.enqueue(runtime, ['inception'])
    second.onModuleInit()
    assert.deepEqual(await second.list(['arrival', 'inception']), {
      arrival: { posterUrl: null, imdbRating: null, pending: true },
      inception: { posterUrl: null, imdbRating: null, pending: true },
    })
    await delay(100)
    assert.equal(seen.length, 1)
  } finally {
    await Promise.all([first.onModuleDestroy(), second.onModuleDestroy()])
  }
})

test('resumes an expired lease after restart and releases it after a successful lookup', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const fetcher: typeof fetch = async () => Response.json({
    ids: { imdb: 'tt2543164' }, type: 'movie', ratings: { imdb: { rating: 7.9 } },
  })
  const store = new MovieMetadataStore(runtime, apiKey, fetcher)
  await store.enqueue(runtime, ['arrival'])
  await owner.query(`UPDATE film_app.movie_metadata_jobs
    SET lease_token = gen_random_uuid(), leased_until = now() + interval '1 minute'`)
  store.onModuleInit()
  try {
    assert.deepEqual(await store.list(['arrival']), {
      arrival: { posterUrl: null, imdbRating: null, pending: true },
    })
    assert.equal((await owner.query('SELECT * FROM film_app.reeldb_requests')).rowCount, 0)
    await owner.query("UPDATE film_app.movie_metadata_jobs SET leased_until = now() - interval '1 second'")
    store.wake()
    await eventually(async () => (await requestMetadata(['arrival'])).arrival?.imdbRating === 7.9)
    assert.equal((await owner.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 0)
  } finally {
    await store.onModuleDestroy()
  }
})

test('bounds request retries while preserving cached values during provider outages', async () => {
  const { MovieMetadataStore } = await import('../src/movie-metadata.js')
  const fetcher: typeof fetch = async () => new Response(null, { status: 503 })
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, imdb_rating, updated_at)
    VALUES ('arrival', 'tt2543164', 7.9, now() - interval '31 days')`)
  const store = new MovieMetadataStore(runtime, apiKey, fetcher)
  await store.enqueue(runtime, ['arrival'])
  store.onModuleInit()
  try {
    for (const attempt of [1, 2, 3]) {
      await eventually(async () => (await owner.query('SELECT attempts FROM film_app.movie_metadata_jobs')).rows[0]?.attempts === attempt)
      assert.deepEqual(await store.list(['arrival']), {
        arrival: { posterUrl: null, imdbRating: 7.9, ...(attempt < 3 ? { pending: true } : {}) },
      })
      if (attempt < 3) {
        await owner.query('UPDATE film_app.movie_metadata_jobs SET available_at = now()')
        store.wake()
      }
    }
    await store.enqueue(runtime, ['arrival'])
    assert.equal((await owner.query('SELECT attempts FROM film_app.movie_metadata_jobs')).rows[0]?.attempts, 3)
    assert.equal((await owner.query('SELECT * FROM film_app.reeldb_requests')).rowCount, 3)
    await owner.query('UPDATE film_app.movie_metadata_jobs SET available_at = now()')
    await store.enqueue(runtime, ['arrival'])
    assert.deepEqual(await store.list(['arrival']), {
      arrival: { posterUrl: null, imdbRating: 7.9, pending: true },
    })
  } finally {
    await store.onModuleDestroy()
  }
})

for (const { limit, age, expiredAge } of [
  { limit: 50, age: '10 seconds', expiredAge: '61 seconds' },
  { limit: 1_000, age: '1 hour', expiredAge: '25 hours' },
]) {
  test(`shares the rolling ${limit}-request allowance between workers`, async () => {
    const { MovieMetadataStore } = await import('../src/movie-metadata.js')
    await owner.query(`INSERT INTO film_app.reeldb_requests (requested_at)
      SELECT now() - $1::interval FROM generate_series(1, $2::integer)`, [age, limit - 1])
    const fetcher: typeof fetch = async input => {
      const imdb = new URL(String(input)).searchParams.get('imdb')
      return Response.json({ ids: { imdb }, type: 'movie', ratings: { imdb: { rating: 7.9 } } })
    }
    const first = new MovieMetadataStore(runtime, apiKey, fetcher)
    const second = new MovieMetadataStore(runtime, apiKey, fetcher)
    await first.enqueue(runtime, ['arrival', 'inception'])
    first.onModuleInit()
    second.onModuleInit()
    try {
      await eventually(async () => (await requestMetadata(['arrival'])).arrival?.imdbRating === 7.9)
      assert.deepEqual(await first.list(['inception']), {
        inception: { posterUrl: null, imdbRating: null, pending: true },
      })
      assert.equal((await owner.query('SELECT count(*)::int AS count FROM film_app.reeldb_requests')).rows[0].count, limit)
      await owner.query('UPDATE film_app.reeldb_requests SET requested_at = now() - $1::interval', [expiredAge])
      first.wake()
      second.wake()
      await eventually(async () => (await requestMetadata(['inception'])).inception?.imdbRating === 7.9)
    } finally {
      await Promise.all([first.onModuleDestroy(), second.onModuleDestroy()])
    }
  })
}

test('the canonical IMDb mapping covers every catalog film exactly once', async () => {
  const { catalog } = await import('../../src/catalog.js')
  const { catalogMovieIds } = await import('../src/movie-imdb-ids.js')
  const mapped = catalogMovieIds()
  assert.deepEqual(mapped.map(([movieId]) => movieId).sort(), catalog.map(({ id }) => id).sort())
  assert.equal(new Set(mapped.map(([, imdbId]) => imdbId)).size, catalog.length)
  assert.deepEqual(mapped.find(([movieId]) => movieId === 'a-town-called-panic'), ['a-town-called-panic', 'tt1433540'])
})

test('an import and metadata completion share a lock order and preserve new descriptions', async () => {
  const { applyMovieCatalog, readMovieCatalog } = await import('../src/movie-catalog-refresh.js')
  const { genres } = await import('../../src/catalog.js')
  const before = await readMovieCatalog(owner)
  const selected = before.filter(movie => movie.id !== 'the-matrix').map(movie => ({
    ...movie, duration: 100, genres: Object.keys(genres) as (keyof typeof genres)[],
    familiarity: movie.id === 'arrival' ? 'known' as const : 'hidden' as const,
  }))
  await owner.query("INSERT INTO film_app.movie_metadata_jobs (movie_id) VALUES ('the-matrix')")
  const worker = await owner.connect()
  let applying: ReturnType<typeof applyMovieCatalog> | undefined
  try {
    await worker.query('BEGIN')
    await worker.query("SET LOCAL lock_timeout = '3s'")
    await worker.query("DELETE FROM film_app.movie_metadata_jobs WHERE movie_id = 'the-matrix'")
    applying = applyMovieCatalog(owner, before, selected, 2, 1)
    void applying.catch(() => {})
    await eventually(async () => (await owner.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'
      AND query = 'LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE'`)).rows.length === 1)
    await worker.query("UPDATE film_app.movie_catalog SET synopsis = 'New description' WHERE id = 'arrival'")
    await worker.query('COMMIT')
    assert.equal((await applying).deactivated, 1)
    const current = await readMovieCatalog(owner)
    assert.equal(current.find(movie => movie.id === 'arrival')?.synopsis, 'New description')
    assert.equal(current.find(movie => movie.id === 'the-matrix')?.catalogActive, false)
    const active = current.filter(movie => movie.catalogActive)

    await owner.query("UPDATE film_app.movie_catalog SET synopsis = NULL WHERE id = 'arrival'")
    await applyMovieCatalog(owner, current, active, 2, 1)
    assert.equal((await readMovieCatalog(owner)).find(movie => movie.id === 'arrival')?.synopsis, null)
    await owner.query("UPDATE film_app.movie_catalog SET catalog_active = false WHERE id = 'arrival'")
    await assert.rejects(applyMovieCatalog(owner, current, active, 2, 1), /changed during the import/)
  } finally {
    await worker.query('ROLLBACK').catch(() => {})
    worker.release()
    await applying?.catch(() => {})
  }
})
