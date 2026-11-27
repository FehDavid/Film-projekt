import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { makePool } from '../src/database.js'
import { selectCatalogMovies, wikidataGenres, type CatalogImportMovie } from '../src/movie-catalog-import.js'
import { fetchCatalogSnapshot, wikidataEndpoint, type CatalogSnapshot } from '../src/movie-catalog-wikidata.js'

const target = 2000

async function readSnapshot(path: string): Promise<CatalogSnapshot> {
  const saved = JSON.parse(await readFile(path, 'utf8')) as Partial<CatalogSnapshot> | null
  if (saved?.source !== wikidataEndpoint || saved.version !== 1
    || !Array.isArray(saved.bindings) || !Array.isArray(saved.failedPages)
    || saved.failedPages.some((page) => typeof page !== 'string')
    || typeof saved.retrievedAt !== 'string' || !Number.isFinite(Date.parse(saved.retrievedAt))) {
    throw new Error('The input must be a saved Wikidata catalog snapshot produced by this script.')
  }
  return { ...saved, source: wikidataEndpoint, version: 1, bindings: saved.bindings, failedPages: saved.failedPages, retrievedAt: saved.retrievedAt }
}

async function writeCatalog(databaseUrl: string, movies: CatalogImportMovie[]): Promise<number> {
  const pool = makePool(databaseUrl, 'MIGRATION_DATABASE_URL')
  try {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query<{ id: string; imdb_id: string }>(`
        INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, synopsis)
        SELECT id, "imdbId", title, year, duration, genres, familiarity, synopsis
        FROM jsonb_to_recordset($1::jsonb) AS movie(
          id text, "imdbId" text, title text, year integer, duration integer,
          genres text[], familiarity text, synopsis text
        )
        ON CONFLICT (imdb_id) DO UPDATE SET
          title = EXCLUDED.title, year = EXCLUDED.year, duration = EXCLUDED.duration,
          genres = EXCLUDED.genres, familiarity = EXCLUDED.familiarity, synopsis = EXCLUDED.synopsis
        RETURNING id, imdb_id
      `, [JSON.stringify(movies)])
      const idByImdb = new Map(result.rows.map(({ id, imdb_id }) => [imdb_id, id]))
      if (movies.some(({ id, imdbId }) => idByImdb.get(imdbId) !== id)) {
        throw new Error('An existing catalog record uses a different ID for the same IMDb title.')
      }
      const { rows: [total] } = await client.query<{ count: number }>('SELECT COUNT(*)::integer AS count FROM film_app.movie_catalog')
      await client.query('COMMIT')
      return total.count
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      input: { type: 'string' },
      output: { type: 'string' },
    },
  })
  const databaseUrl = process.env.MIGRATION_DATABASE_URL?.trim()
  if (!values['dry-run'] && !databaseUrl) throw new Error('Configure MIGRATION_DATABASE_URL in server/.env.')
  const snapshot = values.input
    ? await readSnapshot(values.input)
    : await fetchCatalogSnapshot(target)
  if (values.output) await writeFile(values.output, JSON.stringify(snapshot), { flag: 'wx' })
  const { movies, uniqueCandidates } = selectCatalogMovies(
    snapshot.bindings,
    target,
    Math.min(new Date(snapshot.retrievedAt).getUTCFullYear(), new Date().getUTCFullYear()),
  )
  const imported = movies.filter(({ id, imdbId }) => id === imdbId)
  const known = movies.filter(({ familiarity }) => familiarity === 'known').length
  console.log(`Wikidata query returned ${snapshot.bindings.length} rows and ${uniqueCandidates} eligible new IMDb titles.`)
  console.log(`Selected ${movies.length} films (${movies.length - imported.length} curated, ${imported.length} imported): ${known} known, ${movies.length - known} hidden.`)
  console.log('Imported films use the Hungarian Wikidata title. Familiarity uses the sitelink rank within the primary genre.')
  console.log(`Missing runtime: ${imported.filter(({ duration }) => duration === null).length}; missing synopsis: ${imported.filter(({ synopsis }) => synopsis === null).length}.`)
  for (const genre of Object.keys(wikidataGenres)) {
    const coverage = movies.filter(({ genres }) => genres.some((entry) => entry === genre))
    const knownCount = coverage.filter(({ familiarity }) => familiarity === 'known').length
    console.log(`  ${genre}: ${coverage.length} (${knownCount} known, ${coverage.length - knownCount} hidden)`)
  }
  for (const failed of snapshot.failedPages) console.warn(`Wikidata page failed: ${failed}.`)
  if (movies.length < target) throw new Error(`Only ${movies.length} of the requested ${target} catalog titles are available.`)
  if (values['dry-run']) {
    console.log('Dry run completed without connecting to the database.')
  } else {
    const total = await writeCatalog(databaseUrl!, movies)
    console.log(`Upserted ${movies.length} titles. Catalog now contains ${total}.`)
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Movie catalog import failed.')
  process.exitCode = 1
})
