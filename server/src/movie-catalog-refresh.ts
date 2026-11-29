import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { catalogTarget, isCatalogMovieEligible, minimumGenreCoverage } from '../../shared/movie-catalog-policy.js'
import { catalogCoverage, type CatalogImportMovie } from './movie-catalog-import.js'

export function catalogFingerprint(movies: readonly CatalogImportMovie[]): string {
  const structure = movies.map(({ id, imdbId, title, year, duration, genres, familiarity }) => ({
    id, imdbId, title, year, duration, genres, familiarity,
  })).sort((a, b) => a.id.localeCompare(b.id))
  return createHash('sha256').update(JSON.stringify(structure)).digest('hex')
}

export function validateMovieCatalog(movies: readonly CatalogImportMovie[], target = catalogTarget, minimum = minimumGenreCoverage): void {
  const imdbIds = new Set(movies.map(movie => movie.imdbId))
  if (imdbIds.size !== movies.length || new Set(movies.map(movie => movie.id)).size !== movies.length) {
    throw new Error('The proposed movie catalog contains duplicate movie or IMDb IDs.')
  }
  if (!movies.length || movies.length !== target) throw new Error(`The catalog must contain exactly ${target} unique IMDb titles.`)
  if (movies.some(({ imdbId, year }) => !isCatalogMovieEligible(year, imdbId))) {
    throw new Error('The proposed movie catalog contains an excluded movie.')
  }
  const insufficient = catalogCoverage(movies).filter(({ total, known, hidden }) => total < minimum || !known || !hidden)
  if (insufficient.length) throw new Error(`Insufficient coverage: ${insufficient.map(({ genre }) => genre).join(', ')}.`)
}

export async function readMovieCatalog(db: Pick<Pool, 'query'>): Promise<CatalogImportMovie[]> {
  const { rows } = await db.query<CatalogImportMovie>(`SELECT id, imdb_id AS "imdbId", title, year,
    duration, genres, familiarity, synopsis FROM film_app.movie_catalog ORDER BY id`)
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
    const { rowCount: updated } = await client.query(`
      INSERT INTO film_app.movie_catalog AS saved (id, imdb_id, title, year, duration, genres, familiarity, synopsis)
      SELECT id, "imdbId", title, year, duration, genres, familiarity, synopsis
      FROM jsonb_to_recordset($1::jsonb) AS movie(
        id text, "imdbId" text, title text, year integer, duration integer,
        genres text[], familiarity text, synopsis text
      )
      ON CONFLICT (imdb_id) DO UPDATE SET
        title = EXCLUDED.title, year = EXCLUDED.year, duration = EXCLUDED.duration,
        genres = EXCLUDED.genres, familiarity = EXCLUDED.familiarity
      WHERE (saved.title, saved.year, saved.duration, saved.genres, saved.familiarity)
        IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.year, EXCLUDED.duration, EXCLUDED.genres, EXCLUDED.familiarity)
    `, [JSON.stringify(movies)])
    const { rowCount: removed } = await client.query('DELETE FROM film_app.movie_catalog WHERE NOT (imdb_id = ANY($1::text[]))', [movies.map(movie => movie.imdbId)])
    await client.query('COMMIT')
    return { updated, removed }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
