import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { INestApplication } from '@nestjs/common'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'

const publicOrigin = 'http://127.0.0.1:5173'
const movies = [['arrival', 'tt2543164'], ['inception', 'tt1375666']] as const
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
    UPDATE film_app.movie_catalog SET synopsis_source = NULL, synopsis_issue = NULL;
    UPDATE film_app.reeldb_request_gate SET cooldown_until = '-infinity'`)
})

after(async () => {
  await app?.close()
  await runtime?.end()
  await owner?.end()
  if (cluster) await cluster.stop()
  if (workingDir) await rmdir(workingDir).catch(() => {})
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
  await store.enqueue(runtime, ['the-matrix'])
  store.onModuleInit()
  try {
    await eventually(async () => (await owner.query('SELECT 1 FROM film_app.movie_metadata')).rowCount === 3)
    assert.equal(requests[0], 'tt0133093')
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
    Response.json({ output: [{ content: [{ type: 'output_text', text: outputs.shift() }] }] })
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

test('fetches a ReelDB poster and IMDb rating in one lookup by canonical IMDb ID', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const seen: string[] = []
  const fetcher: typeof fetch = async (input, options) => {
    seen.push(String(input))
    assert(options?.signal instanceof AbortSignal)
    assert.equal(options.redirect, 'error')
    return Response.json({
      ids: { imdb: 'tt2543164' }, type: 'movie', title: 'Arrival',
      poster: 'https://image.reeldb.io/tt2543164.jpg', ratings: { imdb: { rating: 7.9 } },
    })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies: movies.slice(0, 1), apiKey, fetcher })
  assert.deepEqual(summary, { posters: 1, ratings: 1, failures: [] })
  assert.deepEqual(seen, ['https://api.reeldb.io/v1/title?imdb=tt2543164&append=ratings&apikey=test-reeldb'])
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.reeldb.io/tt2543164.jpg', imdbRating: 7.9 },
  })
})

test('normalizes a TMDB CDN poster from a matching ReelDB title', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async () => Response.json({
    ids: { imdb: 'tt0133093' }, type: 'movie', poster: 'https://image.tmdb.org/t/p/original/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg',
  })
  const summary = await syncMovieMetadata({ pool: owner, movies: [['the-matrix', 'tt0133093']], apiKey, fetcher })
  assert.deepEqual(summary, { posters: 1, ratings: 0, failures: [] })
  assert.deepEqual(await requestMetadata(), {
    'the-matrix': { posterUrl: 'https://image.tmdb.org/t/p/w500/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg', imdbRating: null },
  })
})

test('refreshes valid fields and retains cached values for malformed fields', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
    VALUES ('arrival', 'tt2543164', 'https://image.tmdb.org/t/p/w500/old.jpg', 7.8),
           ('inception', 'tt1375666', null, 8.7)`)

  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    return Response.json(imdb === 'tt2543164' ? {
      ids: { imdb }, type: 'movie', poster: 'https://elsewhere.invalid/tt2543164.jpg', ratings: { imdb: { rating: 7.9 } },
    } : {
      ids: { imdb }, type: 'movie', poster: 'https://image.reeldb.io/tt1375666.jpg', ratings: { imdb: { rating: '8.8' } },
    })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, {
    posters: 1,
    ratings: 1,
    failures: [{ movieId: 'arrival', reason: 'poster' }, { movieId: 'inception', reason: 'rating' }],
  })
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/old.jpg', imdbRating: 7.9 },
    inception: { posterUrl: 'https://image.reeldb.io/tt1375666.jpg', imdbRating: 8.7 },
  })
})

test('leaves missing poster and IMDb rating values independently empty', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    return Response.json(imdb === 'tt2543164' ? {
      ids: { imdb }, type: 'movie', poster: null, ratings: { imdb: { rating: 7.9 } },
    } : {
      ids: { imdb }, type: 'movie', poster: 'https://image.reeldb.io/tt1375666.jpg',
    })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, { posters: 1, ratings: 1, failures: [] })
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: null, imdbRating: 7.9 },
    inception: { posterUrl: 'https://image.reeldb.io/tt1375666.jpg', imdbRating: null },
  })
})

test('rejects metadata for a different IMDb ID or a non-movie title', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    return Response.json({
      ids: { imdb: 'tt1375666' }, type: imdb === 'tt2543164' ? 'movie' : 'series',
      poster: 'https://image.reeldb.io/tt1375666.jpg', ratings: { imdb: { rating: 8.8 } },
    })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, {
    posters: 0,
    ratings: 0,
    failures: [{ movieId: 'arrival', reason: 'title' }, { movieId: 'inception', reason: 'title' }],
  })
  assert.deepEqual(await requestMetadata(), {})
})

test('preserves cache on request and JSON failures and reports only safe details', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
    VALUES ('arrival', 'tt2543164', 'https://image.tmdb.org/t/p/w500/old.jpg', 7.8), ('inception', 'tt1375666', null, 8.7)`)
  const fetcher: typeof fetch = async input => {
    if (new URL(String(input)).searchParams.get('imdb') === 'tt2543164') throw new Error(String(input))
    return new Response('invalid JSON')
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, {
    posters: 0,
    ratings: 0,
    failures: [{ movieId: 'arrival', reason: 'request' }, { movieId: 'inception', reason: 'request' }],
  })
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/old.jpg', imdbRating: 7.8 },
    inception: { posterUrl: null, imdbRating: 8.7 },
  })
})

test('stops ReelDB lookups on HTTP 401, 403, or 429', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  for (const status of [401, 403, 429]) {
    const seen: (string | null)[] = []
    const fetcher: typeof fetch = async input => {
      seen.push(new URL(String(input)).searchParams.get('imdb'))
      return new Response(String(input), { status })
    }
    const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
    assert.deepEqual(seen, ['tt2543164'])
    assert.deepEqual(summary, {
      posters: 0, ratings: 0, failures: [{ movieId: 'arrival', reason: 'request', status }],
    })
  }
  assert.deepEqual(await requestMetadata(), {})
})

test('continues ReelDB lookups after an ordinary HTTP failure', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    if (imdb === 'tt2543164') return new Response(String(input), { status: 503 })
    return Response.json({ ids: { imdb }, type: 'movie', ratings: { imdb: { rating: 8.8 } } })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, {
    posters: 0, ratings: 1, failures: [{ movieId: 'arrival', reason: 'request', status: 503 }],
  })
  assert.deepEqual(await requestMetadata(), { inception: { posterUrl: null, imdbRating: 8.8 } })
})

test('rejects poster URLs for a different IMDb ID and ReelDB URLs with query strings', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    return Response.json({
      ids: { imdb }, type: 'movie', poster: imdb === 'tt2543164'
        ? 'https://image.reeldb.io/tt1375666.jpg'
        : 'https://image.reeldb.io/tt1375666.jpg?ref=other',
    })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, {
    posters: 0,
    ratings: 0,
    failures: [{ movieId: 'arrival', reason: 'poster' }, { movieId: 'inception', reason: 'poster' }],
  })
  assert.deepEqual(await requestMetadata(), {})
})

test('rejects IMDb ratings outside the accepted range', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async input => {
    const imdb = new URL(String(input)).searchParams.get('imdb')
    return Response.json({ ids: { imdb }, type: 'movie', ratings: { imdb: { rating: imdb === 'tt2543164' ? 0 : 10.1 } } })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, apiKey, fetcher })
  assert.deepEqual(summary, {
    posters: 0,
    ratings: 0,
    failures: [{ movieId: 'arrival', reason: 'rating' }, { movieId: 'inception', reason: 'rating' }],
  })
  assert.deepEqual(await requestMetadata(), {})
})

test('rejects invalid IMDb identifiers before requesting or writing anything', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  let requests = 0
  const fetcher: typeof fetch = async () => {
    requests++
    return Response.json({})
  }
  await assert.rejects(() => syncMovieMetadata({
    pool: owner, movies: [...movies, ['alien', '../invalid']], apiKey, fetcher,
  }), /Invalid IMDb mapping/)
  assert.equal(requests, 0)
  assert.deepEqual(await requestMetadata(), {})
})

test('the canonical IMDb mapping covers every catalog film exactly once', async () => {
  const { catalog } = await import('../../src/catalog.js')
  const { catalogMovieIds } = await import('../src/movie-imdb-ids.js')
  const mapped = catalogMovieIds()
  assert.deepEqual(mapped.map(([movieId]) => movieId).sort(), catalog.map(({ id }) => id).sort())
  assert.equal(new Set(mapped.map(([, imdbId]) => imdbId)).size, catalog.length)
  assert.deepEqual(mapped.find(([movieId]) => movieId === 'a-town-called-panic'), ['a-town-called-panic', 'tt1433540'])
})
