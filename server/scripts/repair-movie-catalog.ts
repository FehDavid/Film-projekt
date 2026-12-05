import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import type { Pool } from 'pg'
import { catalogNonFeatureIds, catalogOverrides } from '../../shared/catalog-editorial.js'
import { isSelectableCatalogMovie, minimumFeatureMinutes, minimumGenreCoverage } from '../../shared/movie-catalog-policy.js'
import type { Genre } from '../../src/movie-types.js'
import { makePool } from '../src/database.js'
import { catalogCoverage, type CatalogImportMovie } from '../src/movie-catalog-import.js'

interface CatalogRow {
  id: string
  imdb_id: string
  title: string
  year: number
  duration: number | null
  genres: Genre[]
  familiarity: CatalogImportMovie['familiarity']
  synopsis: string | null
  catalog_active: boolean
  evidence_duration: number | null
  evidence_genres: Genre[] | null
}

type Fields = Pick<CatalogRow, 'title' | 'year' | 'duration' | 'genres' | 'synopsis' | 'catalog_active'>
const readRows = async (db: Pick<Pool, 'query'>) => (await db.query<CatalogRow>(`
  SELECT c.id, c.imdb_id, c.title, c.year, c.duration, c.genres, c.familiarity, c.synopsis,
         COALESCE((to_jsonb(c)->>'catalog_active')::boolean, true) AS catalog_active,
         e.duration AS evidence_duration, e.genres AS evidence_genres
  FROM film_app.movie_catalog c
  LEFT JOIN film_app.movie_catalog_evidence e ON e.movie_id = c.id AND e.imdb_id = c.imdb_id
  ORDER BY c.imdb_id`)).rows

function mutableFields({ title, year, duration, genres, synopsis, catalog_active }: Fields): Fields {
  return { title, year, duration, genres, synopsis, catalog_active }
}

function buildRepair(rows: readonly CatalogRow[]) {
  const activeFilms: CatalogImportMovie[] = []
  const archived: { imdbId: string; title: string; reason: string }[] = []
  const manualReview: { imdbId: string; title: string; reasons: string[] }[] = []
  const changes = rows.flatMap(row => {
    const before = mutableFields(row)
    const editorial = Object.hasOwn(catalogOverrides, row.imdb_id) ? catalogOverrides[row.imdb_id] : undefined
    const title = editorial?.title ?? before.title
    const year = editorial?.year ?? before.year
    const duration = editorial?.duration ?? before.duration ?? row.evidence_duration
    const genres = editorial?.genres ?? before.genres
    const synopsis = editorial?.synopsis ?? before.synopsis
    const catalog_active = before.catalog_active && isSelectableCatalogMovie(year, row.imdb_id, duration)
    const after: Fields = { title, year, duration, genres, synopsis, catalog_active }
    if (catalog_active) {
      activeFilms.push({ ...after, id: row.id, imdbId: row.imdb_id, familiarity: row.familiarity })
      const reasons = []
      if (row.evidence_duration !== null && !editorial?.duration && duration !== null
        && Math.abs(duration - row.evidence_duration) >= 15) reasons.push(`runtime: ${duration} / ${row.evidence_duration}`)
      if (row.evidence_genres?.length && !editorial?.genres && !genres.some(genre => row.evidence_genres?.includes(genre))) {
        reasons.push(`genres: ${genres.join('/')} / ${row.evidence_genres.join('/')}`)
      }
      if (reasons.length) manualReview.push({ imdbId: row.imdb_id, title, reasons })
    } else {
      const reason = catalogNonFeatureIds.has(row.imdb_id) ? 'non-feature format'
        : duration === null ? 'unverified runtime' : duration < minimumFeatureMinutes ? 'under 60 minutes'
          : 'inactive or excluded'
      archived.push({ imdbId: row.imdb_id, title, reason })
    }
    if (JSON.stringify(before) === JSON.stringify(after)) return []
    return [{ id: row.id, imdb_id: row.imdb_id, before, after }]
  })
  const coverage = catalogCoverage(activeFilms)
  if (coverage.some(({ total, known, hidden }) => total < minimumGenreCoverage || !known || !hidden)) {
    throw new Error('The repair would leave insufficient active genre or familiarity coverage.')
  }
  const fingerprint = createHash('sha256').update(JSON.stringify({ changes, coverage, archived })).digest('hex')
  const corrected = changes.filter(({ before, after }) => before.title !== after.title || before.year !== after.year
    || before.duration !== after.duration || String(before.genres) !== String(after.genres) || before.synopsis !== after.synopsis).length
  return { fingerprint, total: rows.length, active: activeFilms.length, corrected, archived, coverage, manualReview, changes }
}

async function main() {
  const { values } = parseArgs({ options: {
    'dry-run': { type: 'boolean' }, input: { type: 'string' }, output: { type: 'string' }, backup: { type: 'string' },
  } })
  const previewOnly = Boolean(values['dry-run'])
  if (previewOnly ? !values.output || values.input || values.backup : !values.input || !values.backup || values.output) {
    throw new Error('Use --dry-run --output <file> or --input <preview> --backup <file>.')
  }
  const connection = previewOnly ? 'DATABASE_URL' : 'MIGRATION_DATABASE_URL'
  const url = process.env[connection]
  if (!url) throw new Error(`Configure ${connection} in server/.env.`)
  const pool = makePool(url, connection)
  const save = (path: string, value: unknown) =>
    writeFile(path, JSON.stringify(value, null, 2), { flag: 'wx', encoding: 'utf8', flush: true })
  try {
    const { rows: [{ applied }] } = await pool.query<{ applied: boolean }>(`
      SELECT EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'film_app' AND table_name = 'movie_catalog' AND column_name = 'catalog_active') AS applied`)
    if (previewOnly) {
      const repair = buildRepair(await readRows(pool))
      await save(values.output!, repair)
      console.log(JSON.stringify({ ...repair, changes: repair.changes.length, archived: repair.archived.length,
        manualReview: repair.manualReview.length, migrationApplied: applied }))
      return
    }
    if (!applied) throw new Error('Apply migration 015 before applying the catalogue repair.')
    const approved: { fingerprint: string } = JSON.parse(await readFile(values.input!, 'utf8'))
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SET LOCAL lock_timeout = '10s'")
      await client.query('LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE')
      await client.query('LOCK TABLE film_app.movie_catalog IN SHARE ROW EXCLUSIVE MODE')
      const rows = await readRows(client)
      const repair = buildRepair(rows)
      if (approved.fingerprint !== repair.fingerprint) throw new Error('The catalogue changed. Create a fresh preview.')
      await save(values.backup!, { capturedAt: new Date().toISOString(), fingerprint: repair.fingerprint, rows, changes: repair.changes })
      const { rows: written } = await client.query<Fields & { id: string; imdb_id: string }>(`
        UPDATE film_app.movie_catalog c SET title = s.title, year = s.year, duration = s.duration,
          genres = s.genres, synopsis = s.synopsis, catalog_active = s.catalog_active
        FROM jsonb_to_recordset($1::jsonb) AS s(id text, imdb_id text, title text, year integer,
          duration integer, genres text[], synopsis text, catalog_active boolean)
        WHERE c.id = s.id AND c.imdb_id = s.imdb_id
        RETURNING c.id, c.imdb_id, c.title, c.year, c.duration, c.genres, c.synopsis, c.catalog_active`,
      [JSON.stringify(repair.changes.map(({ id, imdb_id, after }) => ({ id, imdb_id, ...after })))])
      const byId = new Map(written.map(row => [row.imdb_id, row]))
      if (written.length !== repair.changes.length || repair.changes.some(change => {
        const row = byId.get(change.imdb_id)
        return row?.id !== change.id || JSON.stringify(mutableFields(row)) !== JSON.stringify(change.after)
      })) throw new Error('The repaired rows did not match the preview.')
      const after = buildRepair(await readRows(client))
      if (after.changes.length || after.active !== repair.active || after.total !== repair.total) {
        throw new Error('The repaired catalogue did not match the preview.')
      }
      await client.query('COMMIT')
      console.log(JSON.stringify({ corrected: repair.corrected, active: repair.active, archived: repair.archived.length,
        total: repair.total, written: written.length, manualReview: repair.manualReview.length }))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : 'The catalogue repair failed.')
  process.exitCode = 1
})
