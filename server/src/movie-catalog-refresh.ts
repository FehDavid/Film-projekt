import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Pool } from 'pg'
import { withTransaction } from './database-transaction.js'
import { catalogOverrides } from '../../shared/catalog-editorial.js'
import { isMovieId } from '../../shared/movie-id.js'
import { catalogTarget, isSelectableCatalogMovie, minimumGenreCoverage } from '../../shared/movie-catalog-policy.js'
import { catalogCoverage, type CatalogImportMovie } from './movie-catalog-import.js'

export function catalogFingerprint(movies: readonly CatalogImportMovie[]): string {
  const structure = movies.map(({ id, imdbId, title, year, duration, genres, familiarity, catalogActive, evidenceDuration }) => ({
    id, imdbId, title, year, duration, genres, familiarity, catalogActive: catalogActive !== false,
    evidenceDuration: evidenceDuration ?? null, editorialSynopsis: catalogOverrides[imdbId]?.synopsis ?? null,
  })).sort((a, b) => a.id.localeCompare(b.id))
  return createHash('sha256').update(JSON.stringify(structure)).digest('hex')
}

function catalogMembershipChanges(before: readonly CatalogImportMovie[], movies: readonly CatalogImportMovie[]) {
  const existing = new Map(before.map(movie => [movie.imdbId, movie]))
  const selected = new Set(movies.map(movie => movie.imdbId))
  const added = movies.filter(movie => !existing.has(movie.imdbId))
  const reactivated = movies.filter(movie => existing.get(movie.imdbId)?.catalogActive === false)
  const deactivated = before.filter(movie => movie.catalogActive !== false && !selected.has(movie.imdbId))
  return { existing, added, reactivated, deactivated }
}

function catalogReviewFields({ id, imdbId, title, year, duration, genres, familiarity }: CatalogImportMovie) {
  return { id, imdbId, title, year, duration, genres, familiarity }
}

export function catalogChanges(before: readonly CatalogImportMovie[], movies: readonly CatalogImportMovie[]) {
  const { existing, added, reactivated, deactivated } = catalogMembershipChanges(before, movies)
  const updated = movies.flatMap(movie => {
    const saved = existing.get(movie.imdbId)
    if (!saved) return []
    const before = catalogReviewFields(saved)
    const after = catalogReviewFields(movie)
    const synopsis = catalogOverrides[movie.imdbId]?.synopsis
    if (synopsis !== undefined && saved.synopsis !== synopsis) {
      return [{ before: { ...before, synopsis: saved.synopsis }, after: { ...after, synopsis } }]
    }
    return isDeepStrictEqual(before, after) ? [] : [{ before, after }]
  })
  return {
    added: added.map(movie => ({ ...catalogReviewFields(movie), synopsis: catalogOverrides[movie.imdbId]?.synopsis ?? movie.synopsis })),
    reactivated: reactivated.map(catalogReviewFields),
    deactivated: deactivated.map(catalogReviewFields),
    updated,
  }
}

function assertStableMovieIds(existing: ReadonlyMap<string, CatalogImportMovie>, movies: readonly CatalogImportMovie[]) {
  if (movies.some(({ id, imdbId }) => existing.has(imdbId) && existing.get(imdbId)?.id !== id)) {
    throw new Error('The proposed movie catalog changes an existing movie ID.')
  }
}

export function validateCatalogAddition(
  before: readonly CatalogImportMovie[], movies: readonly CatalogImportMovie[], addCount: number,
): void {
  const { existing, added, reactivated, deactivated } = catalogMembershipChanges(before, movies)
  assertStableMovieIds(existing, movies)
  if (added.length !== addCount || reactivated.length || deactivated.length) {
    throw new Error(`The import must add exactly ${addCount} new IMDb IDs. It would add ${added.length}, reactivate ${reactivated.length} and deactivate ${deactivated.length}.`)
  }
}

export interface CatalogImportApproval {
  before: string
  selection: string
  addCount: number | null
}

export function catalogImportApproval(
  before: readonly CatalogImportMovie[], movies: readonly CatalogImportMovie[], addCount: number | null,
): CatalogImportApproval {
  return { before: catalogFingerprint(before), selection: catalogFingerprint(movies), addCount }
}

export function validateCatalogApproval(
  approved: CatalogImportApproval | undefined, current: CatalogImportApproval,
  approvedReview: unknown, currentReview: ReturnType<typeof catalogChanges> & { target: number; coverage: ReturnType<typeof catalogCoverage> },
) {
  if (!approved || approved.before !== current.before || approved.selection !== current.selection || approved.addCount !== current.addCount
    || !isDeepStrictEqual(approvedReview, currentReview)) {
    throw new Error('The input must match a successful preview of the current catalog. Generate a new file with --dry-run --output.')
  }
}

export function validateMovieCatalog(movies: readonly CatalogImportMovie[], target = catalogTarget, minimum = minimumGenreCoverage): void {
  const movieIds = new Set<string>()
  const imdbIds = new Set<string>()
  for (const { id, imdbId } of movies) {
    if (!isMovieId(id)) throw new Error(`Invalid movie ID for ${imdbId}.`)
    if (movieIds.has(id) || imdbIds.has(imdbId)) {
      throw new Error('The proposed movie catalog contains duplicate movie or IMDb IDs.')
    }
    movieIds.add(id)
    imdbIds.add(imdbId)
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
  addCount?: number,
) {
  validateMovieCatalog(movies, target, minimum)
  if (addCount === undefined) {
    assertStableMovieIds(new Map(before.map(movie => [movie.imdbId, movie])), movies)
  } else {
    validateCatalogAddition(before, movies, addCount)
  }

  return withTransaction(pool, async client => {
    // The metadata worker locks a job before updating its catalog row.
    await client.query('LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE')
    await client.query('LOCK TABLE film_app.movie_catalog IN SHARE ROW EXCLUSIVE MODE')
    const lockedCatalog = await readMovieCatalog(client)
    if (catalogFingerprint(lockedCatalog) !== catalogFingerprint(before)
      || !isDeepStrictEqual(catalogChanges(lockedCatalog, movies), catalogChanges(before, movies))) {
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
    const deactivated = addCount === undefined ? (await client.query(`
      UPDATE film_app.movie_catalog SET catalog_active = false
      WHERE catalog_active AND NOT (imdb_id = ANY($1::text[]))
    `, [movies.map(movie => movie.imdbId)])).rowCount : 0
    return { updated, deactivated }
  })
}
