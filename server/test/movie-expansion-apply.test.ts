import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import sharp from 'sharp'
import { checkPoster } from '../src/movie-expansion-files.js'
import { genres, type Genre } from '../../src/movie-types.js'
import omissions from '../scripts/expansion-omissions.json' with { type: 'json' }
import { applyExpansion, previewExpansion, readExpansionCatalog, type ExpansionMovie } from '../src/movie-expansion-apply.js'
import { stopTestPostgres } from './stop-test-postgres.js'

const genreList = Object.keys(genres) as Genre[]
function movie(index: number): ExpansionMovie {
  const imdbId = `tt${900000000 + index}`
  const genre = genreList[Math.floor(index / 2) % genreList.length]
  return {
    id: imdbId, imdbId, title: `Film ${index}`, year: 2001, duration: 90, genres: [genre],
    familiarity: index % 2 ? 'known' : 'hidden', synopsis: `Magyar leírás a(z) ${index}. filmhez.`,
    posterUrl: `https://image.tmdb.org/t/p/w500/${imdbId}.jpg`, imdbRating: 7.4,
    evidence: { genres: [genre], duration: 90 },
  }
}

const selection = Array.from({ length: 5000 }, (_, index) => movie(index))
const corrected = { ...movie(5), imdbId: 'tt12133722', id: 'tt12133722', duration: 85 }
corrected.evidence = { genres: corrected.genres, duration: 85 }
corrected.posterUrl = 'https://image.tmdb.org/t/p/w500/tt12133722.jpg'
selection[5] = corrected

const image = () => sharp({ create: { width: 16, height: 24, channels: 3, background: 'blue' } })

test('poster verification decodes the whole image and rejects headers, truncated files and oversized downloads', async () => {
  const { imdbId, posterUrl } = selection[0]
  const check = (bytes: Buffer, type: string, length = bytes.length) => checkPoster(posterUrl!, imdbId, async (_, init) => {
    assert.equal(new Headers(init?.headers).has('range'), false)
    return new Response(new Uint8Array(bytes), { headers: {
      'content-type': 'image/' + type, 'content-length': String(length),
    } })
  })
  for (const format of ['jpeg', 'png', 'webp'] as const) {
    const valid = await image().toFormat(format).toBuffer()
    assert.equal(await check(valid, format), 'ok')
    assert.equal(await check(valid.subarray(0, format === 'jpeg' ? 3 : format === 'png' ? 8 : 12), format), 'broken')
    assert.equal(await check(valid.subarray(0, Math.floor(valid.length / 2)), format), 'broken')
    assert.equal(await check(valid, format, 20 * 1024 * 1024), 'broken')
  }
})

async function expansionCli(t: TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'filmest-release-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const dir = join(cwd, 'outputs', 'catalog-5000')
  await mkdir(dir, { recursive: true })
  const path = (name: string) => join(dir, name + '.json')
  const jpeg = (await image().jpeg().toBuffer()).toString('base64')
  const run = (args: string[], statuses: (number | 'truncated')[] = []) => {
    const mock = `const statuses = ${JSON.stringify(statuses)}
      globalThis.fetch = async url => {
        console.log('GET', url)
        const status = statuses.shift() ?? 503
        const jpeg = Buffer.from('${jpeg}', 'base64')
        return new Response(status === 'truncated' ? jpeg.subarray(0, 3) : jpeg, {
          status: status === 'truncated' ? 200 : status, headers: { 'content-type': 'image/jpeg' },
        })
      }`
    const result = spawnSync(process.execPath, [
      '--import', import.meta.resolve('tsx'), '--import', 'data:text/javascript,' + encodeURIComponent(mock),
      resolve('server/scripts/expand-movie-catalog.ts'), ...args,
    ], {
      cwd, encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: '', MIGRATION_DATABASE_URL: '', TSX_TSCONFIG_PATH: resolve('server/tsconfig.json') },
    })
    if (result.error) throw result.error
    return result
  }
  return {
    run, path,
    write: (name: string, data: unknown) => writeFile(path(name), JSON.stringify(data)),
    read: async (name: string) => JSON.parse(await readFile(path(name), 'utf8')),
  }
}

test('release poster CLI resumes after network loss and retries broken images without a database', async t => {
  const { run, write, read } = await expansionCli(t)
  const movies = selection.slice(10, 22)
  await write('release', movies)
  const audit = ['posters', '--release']
  const stopped = run(audit, [200, 200, 200, 404])
  assert.equal(stopped.status, 1)
  assert.match(stopped.stderr, /network unavailable/)
  const cache = await read('posters-v2')
  assert.deepEqual(movies.map(m => cache[m.posterUrl!]), ['ok', 'ok', 'ok', 'broken', ...Array(8).fill('retry')])
  const resumed = run(audit, Array(9).fill(200))
  assert.equal(resumed.status, 0, resumed.stderr)
  assert.deepEqual(resumed.stdout.match(/GET https:\/\/\S+/g), movies.slice(3).map(m => 'GET ' + m.posterUrl))
  assert.deepEqual(Object.values(await read('posters-v2')), Array(12).fill('ok'))
  const repeated = run(audit)
  assert.equal(repeated.status, 0, repeated.stderr)
  assert.doesNotMatch(repeated.stdout, /GET /)
  await write('release', [{ ...movies[0], posterUrl: 'https://image.reeldb.io/tt0000001.jpg' }])
  const invalid = run(audit)
  assert.match(invalid.stderr, /Invalid posters/)
  assert.doesNotMatch(invalid.stdout, /GET /)
  await write('release', movies.slice(0, 1))
  for (const flags of [['--refresh', '--release'], ['--release', '--refresh']]) {
    const refreshed = run(['posters', ...flags], [200])
    assert.equal(refreshed.status, 0, refreshed.stderr)
    assert.match(refreshed.stdout, /GET /)
  }
})

test('release preview counts poster states and apply checks every poster, release and review before connecting', async t => {
  const { run, write, read, path } = await expansionCli(t)
  const movies = selection.slice(9).map(m => ({ ...m, catalogActive: true }))
  const added = movies.slice(-3000)
  await write('source', movies.slice(0, -3000))
  await write('selection', [...added, ...omissions.map(imdbId => ({ imdbId }))])
  await write('descriptions', Object.fromEntries(added.map(m => [m.imdbId, m.synopsis])))
  const preview = run(['preview'])
  assert.equal(preview.status, 0, preview.stderr)
  assert.match(preview.stdout, /pending: 4991/)
  assert.deepEqual(await read('release'), movies)
  const review = await read('review')
  const apply = () => run(['apply', review.selection])
  assert.match(apply().stderr, /Check posters/)
  const states = Object.fromEntries(movies.map(m => [m.posterUrl!, 'ok']))
  await write('posters', states)
  assert.match(run(['preview']).stdout, /pending: 4991/)
  assert.match(apply().stderr, /Check posters/)
  await writeFile(path('posters-v2'), '{')
  assert.equal(run(['preview']).status, 1)
  await write('posters-v2', { [added[0].posterUrl!]: 'unknown' })
  assert.match(run(['preview']).stderr, /Invalid posters-v2.json/)
  delete states[added[0].posterUrl!]
  delete states[added[1].posterUrl!]
  await write('posters-v2', states)
  run(['posters', '--release'], ['truncated', 503])
  assert.equal((await read('posters-v2'))[added[0].posterUrl!], 'broken')
  const partial = run(['preview'])
  assert.equal(partial.status, 0, partial.stderr)
  for (const count of ['ok: 4989', 'broken: 1', 'retry: 1', 'pending: 0']) assert.ok(partial.stdout.includes(count))
  assert.match(apply().stderr, /Check posters/)
  const audit = run(['posters', '--release'], [200, 200])
  assert.equal(audit.status, 0, audit.stderr)
  assert.equal(audit.stdout.match(/GET /g)?.length, 2)
  // Only a complete, unchanged release reaches the deliberately missing database configuration.
  assert.match(apply().stderr, /MIGRATION_DATABASE_URL/)
  assert.match(run(['apply', 'wrong-fingerprint']).stderr, /preview/i)
  await write('release', [{ ...movies[0], synopsis: 'Changed.' }, ...movies.slice(1)])
  assert.match(apply().stderr, /preview/i)
  await write('release', movies)
  await write('review', { ...review, added: [] })
  assert.match(apply().stderr, /preview/i)
})

test('preview protects saved IDs, archives, descriptions, evidence and populated metadata', () => {
  const first = selection[0]
  const baseline = [{ ...first, posterUrl: null }, { ...movie(5001), catalogActive: false }]
  const review = previewExpansion(baseline, selection)
  assert.deepEqual(review.repaired, [first.imdbId])
  assert.deepEqual(previewExpansion([...baseline].reverse(), [...selection].reverse()), review)
  for (const changes of [
    { id: 'other' }, { synopsis: 'Edited.' }, { catalogActive: false }, { imdbRating: 8.1 },
    { evidence: { genres: null, duration: 83 } }, { posterUrl: 'https://image.tmdb.org/t/p/w500/old.jpg' },
  ]) {
    assert.throws(() => previewExpansion([{ ...first, ...changes }], selection), /Unexpected change/)
  }
  assert.throws(() => previewExpansion([movie(5001)], selection), /Cannot archive/)
  assert.throws(() => previewExpansion([{ ...movie(5001), id: first.id, catalogActive: false }], selection), /reserved/)
  assert.throws(() => previewExpansion([first], selection, [first.imdbId]), /Unexpected change/)
})

test('the December release requires an explicit edition and exactly 2496 known and 2495 hidden titles', () => {
  const release = selection.slice(9)
  const preview = (rows: ExpansionMovie[]) => previewExpansion([], rows, [], 'December-4991')
  assert.throws(() => previewExpansion([], release), /exactly 5000/)
  assert.equal(preview(release).added.length, 4991)
  assert.throws(() => preview(release.slice(1)), /exactly 4991/)
  assert.throws(() => preview(selection.slice(0, 4991)), /2496 known/)
  for (const imdbId of ['tt0318034', 'tt2280964', 'tt43683692', 'tt2011232']) {
    assert.throws(() => preview([{ ...release[0], imdbId }, ...release.slice(1)]), /Excluded movie/)
  }
})

for (const edition of ['full', 'December-4991'] as const) {
  const [first, second, ...rest] = edition === 'full' ? selection : selection.slice(9)
  const preview = (changes: Partial<ExpansionMovie>) =>
    previewExpansion([], [{ ...first, ...changes }, second, ...rest], [], edition)
  const sameTitle = second.title.replace('Film ', 'ＦILM-')

  test(edition + ' preview rejects duplicate posters', () => {
    assert.throws(() => preview({ posterUrl: second.posterUrl }),
      new RegExp(`Duplicate poster.*${first.imdbId}.*${second.imdbId}`))
  })
  test(edition + ' preview checks normalized titles within the same year', () => {
    assert.throws(() => preview({ title: sameTitle }),
      new RegExp(`Duplicate title and year.*${first.imdbId}.*${second.imdbId}`))
    assert.doesNotThrow(() => preview({ title: sameTitle, year: second.year + 1 }))
  })
  test(edition + ' preview accepts 320 characters and rejects longer synopses', () => {
    assert.doesNotThrow(() => preview({ synopsis: 'x'.repeat(320) }))
    assert.throws(() => preview({ synopsis: 'x'.repeat(321) }), new RegExp(`320.*${first.imdbId}`))
  })
}

test('preview requires 5000 unique and balanced complete cards', () => {
  const replaceFirst = (changed: Partial<ExpansionMovie>) => [{ ...selection[0], ...changed }, ...selection.slice(1)]
  assert.throws(() => previewExpansion([], selection.slice(1)), /exactly 5000/)
  assert.throws(() => previewExpansion([], replaceFirst({ familiarity: 'known' })), /equal numbers/)
  assert.throws(() => previewExpansion([], replaceFirst({ synopsis: selection[1].synopsis })), /Duplicate synopsis/)
  assert.throws(() => previewExpansion([], replaceFirst({ evidence: { genres: ['animation'], duration: 90 } })), /animation/)
  for (const invalid of [
    { duration: 59 }, { year: 1989 }, { posterUrl: null }, { imdbRating: 10.5 },
    { synopsis: '  ' }, { title: '' }, { id: selection[1].id }, { imdbId: 'wrong' }, { genres: [] },
  ]) assert.throws(() => previewExpansion([], replaceFirst(invalid)))
})

test('every removed title needs a distinct new movie with matching genre and familiarity', () => {
  const previous = selection.slice(0, -1)
  const addition = selection.at(-1)!
  const incomplete = { ...movie(6000), genres: addition.genres, familiarity: addition.familiarity, posterUrl: null }
  const review = previewExpansion([...previous, incomplete], selection)
  assert.deepEqual(review.replacements, [{ archived: incomplete.imdbId, added: addition.imdbId }])
  assert.throws(() => previewExpansion([...previous, { ...incomplete, familiarity: 'hidden' }], selection), /replacement/)
  assert.throws(() => previewExpansion([...previous, { ...incomplete, genres: ['documentary'] }], selection), /replacement/)
  const second = { ...incomplete, id: 'another', imdbId: 'tt900006002' }
  assert.throws(() => previewExpansion([...previous.slice(0, -1), incomplete, second], selection), /replacement/)
})

test('only the confirmed duration correction with matching evidence is allowed', () => {
  const old = { ...corrected, duration: 125 }
  assert.deepEqual(previewExpansion([old], selection).durationCorrections, [{ imdbId: old.imdbId, from: 125, to: 85 }])
  assert.throws(() => previewExpansion([{ ...old, evidence: undefined }], selection), /Unexpected change/)
  assert.throws(() => previewExpansion([{ ...selection[0], duration: 125 }], selection), /Unexpected change/)
})

test('expansion checks the preview under lock, creates an exclusive backup, rolls back and commits only once', async t => {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => address && typeof address === 'object' ? resolve(address.port) : reject(new Error('No port')))
    })
  })
  const dir = await mkdtemp(join(tmpdir(), 'film-expansion-'))
  const password = randomBytes(32).toString('hex')
  const cluster = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'), port, password, persistent: false, autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {},
  })
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const pool = new Pool({ connectionString: url })
  t.after(async () => {
    await pool.end()
    await stopTestPostgres(cluster, dir)
  })
  await cluster.initialise()
  await cluster.start()
  const runtime = `postgresql://film_app_runtime:${randomBytes(32).toString('hex')}@127.0.0.1:${port}/postgres`
  execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
    env: { ...process.env, MIGRATION_DATABASE_URL: url, DATABASE_URL: runtime, DATABASE_SSL_CA: '' },
  })
  const retired = movie(6000)
  const archived = movie(6001)
  const broken = selection[2].imdbId
  await pool.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, synopsis, catalog_active)
    SELECT id, id, title, year, duration, genres, familiarity, synopsis, id <> $2
    FROM jsonb_to_recordset($1::jsonb) AS r(id text, title text, year integer, duration integer,
      genres text[], familiarity text, synopsis text)`, [JSON.stringify([...selection.slice(0, 1995), retired, archived]), archived.id])
  await pool.query(`INSERT INTO film_app.movie_catalog_evidence SELECT id, imdb_id, genres, duration FROM film_app.movie_catalog`)
  await pool.query('UPDATE film_app.movie_catalog SET duration = 125 WHERE id = $1', [corrected.id])
  await pool.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
    SELECT id, imdb_id, 'https://image.tmdb.org/t/p/w500/' || CASE WHEN id = $1 THEN 'broken' ELSE id END || '.jpg',
      CASE WHEN id = $2 THEN NULL ELSE 7.4 END FROM film_app.movie_catalog WHERE id <> $3`,
  [broken, retired.id, selection[1].id])
  await pool.query('INSERT INTO film_app.movie_metadata_jobs (movie_id) VALUES ($1), ($2)', [broken, retired.id])
  const before = await readExpansionCatalog(pool)
  const review = previewExpansion(before, selection, [broken])
  const backup = join(dir, 'backup.json')
  assert.equal(review.added.length, 3005)
  assert.deepEqual(review.archived, [retired.imdbId])
  assert.deepEqual(review.repaired, [corrected.imdbId, selection[1].imdbId, broken])
  const edited = [...selection.slice(0, -1), { ...selection.at(-1)!, synopsis: 'New synopsis.' }]
  await assert.rejects(applyExpansion(pool, edited, review, backup), /changed/)
  await pool.query("UPDATE film_app.movie_catalog SET synopsis = 'Edited.' WHERE id = $1", [archived.id])
  await assert.rejects(applyExpansion(pool, selection, review, backup), /changed/)
  await pool.query('UPDATE film_app.movie_catalog SET synopsis = $1 WHERE id = $2', [archived.synopsis, archived.id])

  const orphan = selection.at(-1)!.id
  await pool.query('INSERT INTO film_app.movie_metadata (movie_id, imdb_id) VALUES ($1, $1)', [orphan])
  const failed = join(dir, 'failed.json')
  await assert.rejects(applyExpansion(pool, selection, review, failed), /Conflicting metadata/)
  assert.deepEqual(await readExpansionCatalog(pool), before)
  const card = selection.at(-1)!
  await pool.query('UPDATE film_app.movie_metadata SET poster_url = $2, imdb_rating = 1 WHERE movie_id = $1',
    [orphan, card.posterUrl])
  await assert.rejects(applyExpansion(pool, selection, review, join(dir, 'mismatch.json')), /Conflicting metadata/)
  await pool.query('UPDATE film_app.movie_metadata SET imdb_rating = $2 WHERE movie_id = $1', [orphan, card.imdbRating])
  await assert.rejects(applyExpansion(pool, selection, review, failed), { code: 'EEXIST' })
  const result = await applyExpansion(pool, selection, JSON.parse(JSON.stringify(review)), backup)
  assert.deepEqual(result, { added: 3005, repaired: 3, archived: 1 })
  const snapshot = JSON.parse(await readFile(backup, 'utf8'))
  assert.equal(snapshot.catalog.length, before.length)
  assert.equal(snapshot.jobs.length, 2)
  assert.deepEqual(snapshot.review, review)
  const stored = await readExpansionCatalog(pool)
  assert.equal(stored.filter(row => row.catalogActive).length, 5000)
  assert.equal(stored.find(row => row.imdbId === corrected.imdbId)?.duration, 85)
  assert.deepEqual(stored.filter(row => !row.catalogActive).map(row => row.id), [retired.id, archived.id])
  assert.equal((await pool.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 0)
  assert.deepEqual(await applyExpansion(pool, selection, review, backup), { added: 0, repaired: 0, archived: 0 })

  const restore = await pool.connect()
  try {
    await restore.query('BEGIN')
    await restore.query('DELETE FROM film_app.movie_catalog; DELETE FROM film_app.movie_metadata')
    for (const [table, rows] of [
      ['movie_catalog', snapshot.catalog], ['movie_metadata', snapshot.metadata],
      ['movie_catalog_evidence', snapshot.evidence], ['movie_metadata_jobs', snapshot.jobs],
    ]) {
      await restore.query(`INSERT INTO film_app.${table}
        SELECT * FROM json_populate_recordset(NULL::film_app.${table}, $1::json)`, [JSON.stringify(rows)])
    }
    assert.deepEqual(await readExpansionCatalog(restore), before)
    assert.equal((await restore.query('SELECT * FROM film_app.movie_metadata_jobs')).rowCount, 2)
  } finally {
    await restore.query('ROLLBACK')
    restore.release()
  }
})
