import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { genres, type Genre } from '../../src/movie-types.js'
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
