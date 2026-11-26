import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import type { INestApplication } from '@nestjs/common'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'

const publicOrigin = 'http://127.0.0.1:5173'
const movies = [['arrival', 'tt2543164'], ['inception', 'tt1375666']] as const
const credentials = { tmdbAccessToken: 'test-tmdb', omdbApiKey: 'test-omdb' }
let cluster: EmbeddedPostgres | undefined
let workingDir: string | undefined
let owner: Pool
let runtime: Pool | undefined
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
  app = await createApp({ pool: runtime, publicOrigin })
  await app.listen(0, '127.0.0.1')
  baseUrl = await app.getUrl()
})

beforeEach(async () => {
  await owner.query('DELETE FROM film_app.movie_metadata')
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

async function requestMetadata() {
  const response = await fetch(`${baseUrl}/api/movies/metadata`)
  assert.equal(response.status, 200)
  return response.json()
}

test('exposes only cached poster URLs and numeric ratings on a public route', async () => {
  assert.deepEqual(await requestMetadata(), {})
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
    VALUES ('arrival', 'tt2543164', 'https://image.tmdb.org/t/p/w500/arrival.jpg', 7.9),
           ('inception', 'tt1375666', null, 8.8)`)
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/arrival.jpg', imdbRating: 7.9 },
    inception: { posterUrl: null, imdbRating: 8.8 },
  })
})

test('fetches movie poster paths and IMDb ratings by their canonical external IDs', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const seen: string[] = []
  const fetcher: typeof fetch = async (input, options) => {
    const url = new URL(String(input))
    assert(options?.signal instanceof AbortSignal)
    assert.equal(options.redirect, 'error')
    if (url.hostname === 'api.themoviedb.org') {
      seen.push(url.pathname)
      assert.equal(url.searchParams.get('external_source'), 'imdb_id')
      assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer test-tmdb')
      return Response.json({ movie_results: [{ poster_path: '/arrival.jpg' }], tv_results: [{ poster_path: '/wrong.jpg' }] })
    }
    assert.equal(url.origin, 'https://www.omdbapi.com')
    assert.equal(url.searchParams.get('apikey'), 'test-omdb')
    seen.push(url.searchParams.get('i') ?? '')
    return Response.json({ Response: 'True', imdbID: 'tt2543164', imdbRating: '7.9' })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies: movies.slice(0, 1), credentials, fetcher })
  assert.deepEqual(summary, { posters: 1, ratings: 1, failures: [] })
  assert.deepEqual(seen.sort(), ['/3/find/tt2543164', 'tt2543164'])
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/arrival.jpg', imdbRating: 7.9 },
  })
})

test('retains a cached provider value when the other provider refreshes it or sends invalid data', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  await owner.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
    VALUES ('arrival', 'tt2543164', 'https://image.tmdb.org/t/p/w500/old.jpg', 7.8),
           ('inception', 'tt1375666', null, 8.7)`)

  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname === '/3/find/tt2543164') {
      return Response.json({ movie_results: [{ poster_path: '//elsewhere.invalid/poster.jpg' }] })
    }
    if (url.searchParams.get('i') === 'tt2543164') {
      return Response.json({ Response: 'True', imdbID: 'tt2543164', imdbRating: '7.9' })
    }
    if (url.pathname === '/3/find/tt1375666') {
      return Response.json({ movie_results: [{ poster_path: '/inception.png' }] })
    }
    return Response.json({ Response: 'True', imdbID: 'tt2543164', imdbRating: '7.0' })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, credentials, fetcher })
  assert.deepEqual(summary, {
    posters: 1,
    ratings: 1,
    failures: [{ movieId: 'arrival', source: 'TMDB' }, { movieId: 'inception', source: 'OMDb' }],
  })
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: 'https://image.tmdb.org/t/p/w500/old.jpg', imdbRating: 7.9 },
    inception: { posterUrl: 'https://image.tmdb.org/t/p/w500/inception.png', imdbRating: 8.7 },
  })
})

test('leaves unavailable values empty and ignores non-movie TMDB matches', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input))
    if (url.pathname === '/3/find/tt2543164') {
      return Response.json({ movie_results: [], tv_results: [{ poster_path: '/wrong.jpg' }] })
    }
    if (url.searchParams.get('i') === 'tt2543164') {
      return Response.json({ Response: 'True', imdbID: 'tt2543164', imdbRating: '7.9' })
    }
    if (url.pathname === '/3/find/tt1375666') {
      return Response.json({ movie_results: [{ poster_path: '/inception.webp' }] })
    }
    return Response.json({ Response: 'True', imdbID: 'tt1375666', imdbRating: 'N/A' })
  }
  const summary = await syncMovieMetadata({ pool: owner, movies, credentials, fetcher })
  assert.deepEqual(summary, { posters: 1, ratings: 1, failures: [] })
  assert.deepEqual(await requestMetadata(), {
    arrival: { posterUrl: null, imdbRating: 7.9 },
    inception: { posterUrl: 'https://image.tmdb.org/t/p/w500/inception.webp', imdbRating: null },
  })
})

test('rejects invalid IMDb identifiers before requesting or writing anything', async () => {
  const { syncMovieMetadata } = await import('../src/movie-metadata-sync.js')
  let requests = 0
  const fetcher: typeof fetch = async () => {
    requests++
    return Response.json({})
  }
  await assert.rejects(() => syncMovieMetadata({
    pool: owner, movies: [...movies, ['alien', '../invalid']], credentials, fetcher,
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
