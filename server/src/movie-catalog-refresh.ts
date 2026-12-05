import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { catalogOverrides } from '../../shared/catalog-editorial.js'
import { catalogTarget, isSelectableCatalogMovie, minimumGenreCoverage } from '../../shared/movie-catalog-policy.js'
import { catalogCoverage, type CatalogImportMovie } from './movie-catalog-import.js'

export function catalogFingerprint(movies: readonly CatalogImportMovie[]): string {
  const structure = movies.map(({ id, imdbId, title, year, duration, genres, familiarity, catalogActive, evidenceDuration }) => ({
    id, imdbId, title, year, duration, genres, familiarity, catalogActive: catalogActive !== false,
    evidenceDuration: evidenceDuration ?? null, editorialSynopsis: catalogOverrides[imdbId]?.synopsis ?? null,
  })).sort((a, b) => a.id.localeCompare(b.id))
  return createHash('sha256').update(JSON.stringify(structure)).digest('hex')
}

export function validateMovieCatalog(movies: readonly CatalogImportMovie[], target = catalogTarget, minimum = minimumGenreCoverage): void {
  const imdbIds = new Set(movies.map(movie => movie.imdbId))
  if (imdbIds.size !== movies.length || new Set(movies.map(movie => movie.id)).size !== movies.length) {
    throw new Error('The proposed movie catalog contains duplicate movie or IMDb IDs.')
  }
  if (!movies.length || movies.length !== target) throw new Error(`The catalog must contain exactly ${target} unique IMDb titles.`)
  if (movies.some(({ imdbId, year, duration, catalogActive }) => catalogActive === false || !isSelectableCatalogMovie(year, imdbId, duration))) {
    throw new Error('The proposed movie catalog contains an inactive or ineligible title.')
  }
  const insufficient = catalogCoverage(movies).filter(({ total, known, hidden }) => total < minimum || !known || !hidden)
  if (insufficient.length) throw new Error(`Insufficient coverage: ${insufficient.map(({ genre }) => genre).join(', ')}.`)
}

export async function readMovieCatalog(db: Pick<Pool, 'query'>): Promise<CatalogImportMovie[]> {
  const { rows } = await db.query<CatalogImportMovie>(`SELECT c.id, c.imdb_id AS "imdbId", c.title, c.year,
    c.duration, c.genres, c.familiarity, c.synopsis, c.catalog_active AS "catalogActive", e.duration AS "evidenceDuration"
    FROM film_app.movie_catalog c
    LEFT JOIN film_app.movie_catalog_evidence e ON e.movie_id = c.id AND e.imdb_id = c.imdb_id
    ORDER BY c.id`)
  return rows
}

export async function applyMovieCatalog(
  pool: Pool,
  before: readonly CatalogImportMovie[],
  movies: readonly CatalogImportMovie[],
  target = catalogTarget,
  minimum = minimumGenreCoverage,
) {
  validateMovieCatalog(movies, target, minimum)
  const previousIds = new Map(before.map(movie => [movie.imdbId, movie.id]))
  if (movies.some(({ id, imdbId }) => previousIds.has(imdbId) && previousIds.get(imdbId) !== id)) {
    throw new Error('The proposed movie catalog changes an existing movie ID.')
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // The metadata worker locks a job before updating its catalog row.
    await client.query('LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE')
    await client.query('LOCK TABLE film_app.movie_catalog IN SHARE ROW EXCLUSIVE MODE')
    if (catalogFingerprint(await readMovieCatalog(client)) !== catalogFingerprint(before)) {
      throw new Error('The database catalog changed during the import. Run the preview again.')
    }
    const selected = movies.map(movie => ({
      ...movie,
      synopsis: catalogOverrides[movie.imdbId]?.synopsis ?? movie.synopsis,
    }))
    const editorialSynopses = selected.filter(movie => catalogOverrides[movie.imdbId]?.synopsis !== undefined).map(movie => movie.imdbId)
    const { rowCount: updated } = await client.query(`
      INSERT INTO film_app.movie_catalog AS saved (id, imdb_id, title, year, duration, genres, familiarity, synopsis, catalog_active)
      SELECT id, "imdbId", title, year, duration, genres, familiarity, synopsis, true
      FROM jsonb_to_recordset($1::jsonb) AS movie(
        id text, "imdbId" text, title text, year integer, duration integer,
        genres text[], familiarity text, synopsis text
      )
      ON CONFLICT (imdb_id) DO UPDATE SET
        title = EXCLUDED.title, year = EXCLUDED.year, duration = EXCLUDED.duration,
        genres = EXCLUDED.genres, familiarity = EXCLUDED.familiarity, catalog_active = true,
        synopsis = CASE WHEN EXCLUDED.imdb_id = ANY($2::text[]) THEN EXCLUDED.synopsis ELSE saved.synopsis END
      WHERE NOT saved.catalog_active
        OR (saved.title, saved.year, saved.duration, saved.genres, saved.familiarity)
          IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.year, EXCLUDED.duration, EXCLUDED.genres, EXCLUDED.familiarity)
        OR (EXCLUDED.imdb_id = ANY($2::text[]) AND saved.synopsis IS DISTINCT FROM EXCLUDED.synopsis)
    `, [JSON.stringify(selected), editorialSynopses])
    const { rowCount: deactivated } = await client.query(`
      UPDATE film_app.movie_catalog SET catalog_active = false
      WHERE catalog_active AND NOT (imdb_id = ANY($1::text[]))
    `, [movies.map(movie => movie.imdbId)])
    await client.query('COMMIT')
    return { updated, deactivated }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
