import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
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
let app: INestApplication | undefined
let baseUrl: string

before(async () => {
  const { createApp } = await import('../src/app.js')
  const port = await availablePort()
  workingDir = await mkdtemp(join(tmpdir(), 'film-metadata-'))
  const password = randomBytes(32).toString('hex')
  const ownerUrl = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const runtimeUrl = `postgresql://film_app_runtime:${randomBytes(32).toString('hex')}@127.0.0.1:${port}/postgres`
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
