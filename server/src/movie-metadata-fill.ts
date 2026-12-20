import type { Pool } from 'pg'
import { withTransaction } from './database-transaction.js'
import { isRecord } from '../../src/movie-data.js'
import { isMovieId } from '../../shared/movie-id.js'
import type { MovieMetadata } from '../../shared/movie-metadata.js'
import {
  isImdbRating, isReelDbImdbId, readReelDbPosterUrl, requestReelDbMetadata, type FieldFailure,
} from './movie-metadata-sync.js'
import { applyReelDbCooldown, reserveReelDbRequest } from './reeldb-quota.js'

type Values = Pick<MovieMetadata, 'posterUrl' | 'imdbRating'>
type Outcome = 'available' | 'no-values' | 'invalid-title' | 'request-error' | 'quota-blocked'
  | 'inactive-or-missing' | 'metadata-identity-conflict' | 'complete'

interface Target extends Values {
  movieId: string
  imdbId: string
  title: string
  active: boolean
  conflict: boolean
  updatedAt: Date | null
}

interface PreviewEntry {
  movieId: string | null
  imdbId: string
  title: string | null
  stored: Values | null
  outcome: Outcome
  proposed: Values | null
  invalidFields: FieldFailure[]
  httpStatus?: number
  waitMs?: number
}

interface MetadataBackup {
  movieId: string
  imdbId: string
  previous: Values | null
  updatedAt: Date | null
}

export class MovieMetadataFillError extends Error {}

const normalizeRating = (rating: number): number => Math.round(rating * 10) / 10

function validateIds(ids: readonly unknown[]): void {
  if (!ids.length || ids.length > 42 || !ids.every(isReelDbImdbId) || new Set(ids).size !== ids.length) {
    throw new MovieMetadataFillError('Provide between 1 and 42 unique IMDb title IDs.')
  }
}

const readTargets = async (db: Pick<Pool, 'query'>, ids: readonly string[]) => {
  const { rows } = await db.query<Target>(`SELECT c.id AS "movieId", c.imdb_id AS "imdbId", c.title,
    c.catalog_active AS active, m.poster_url AS "posterUrl", m.imdb_rating::float8 AS "imdbRating",
    m.updated_at AS "updatedAt",
    (m.imdb_id IS NOT NULL AND m.imdb_id <> c.imdb_id) OR EXISTS (
      SELECT FROM film_app.movie_metadata other WHERE other.imdb_id = c.imdb_id AND other.movie_id <> c.id
    ) AS conflict
    FROM film_app.movie_catalog c
    LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id
    WHERE c.imdb_id = ANY($1::text[])`, [ids])
  return new Map(rows.map(row => [row.imdbId, row]))
}

export function reserveMetadataLookup(pool: Pool) {
  return withTransaction(pool, async db => {
    await db.query('SELECT 1 FROM film_app.reeldb_request_gate WHERE singleton FOR UPDATE')
    return reserveReelDbRequest(db)
  })
}

export async function previewMissingMovieMetadata(
  pool: Pool, ids: readonly string[], apiKey: string, fetcher: typeof fetch = fetch,
) {
  validateIds(ids)
  const targets = await readTargets(pool, ids)
  const entries: PreviewEntry[] = []
  for (const imdbId of ids) {
    const row = targets.get(imdbId)
    const entry: PreviewEntry = {
      movieId: row?.movieId ?? null, imdbId, title: row?.title ?? null, stored: null,
      outcome: 'inactive-or-missing', proposed: null, invalidFields: [],
    }
    entries.push(entry)
    if (!row?.active) continue
    if (row.conflict) {
      entry.outcome = 'metadata-identity-conflict'
      continue
    }
    entry.stored = { posterUrl: row.posterUrl, imdbRating: row.imdbRating }
    if (row.posterUrl !== null && row.imdbRating !== null) {
      entry.outcome = 'complete'
      continue
    }

    const waitMs = await reserveMetadataLookup(pool)
    if (waitMs > 0) {
      entry.outcome = 'quota-blocked'
      entry.waitMs = waitMs
      continue
    }

    const result = await requestReelDbMetadata(imdbId, apiKey, fetcher)
    if (result.kind === 'request-error') {
      await applyReelDbCooldown(pool, result)
      entry.httpStatus = result.status
    }
    if (result.kind !== 'title') {
      entry.outcome = result.kind
      continue
    }

    entry.invalidFields = result.invalidFields.filter(field => field === 'poster' ? row.posterUrl === null : row.imdbRating === null)
    const posterUrl = row.posterUrl === null ? result.values.posterUrl : null
    const rating = result.values.imdbRating
    const imdbRating = row.imdbRating === null && rating !== null ? normalizeRating(rating) : null
    if (posterUrl !== null || imdbRating !== null) {
      entry.outcome = 'available'
      entry.proposed = { posterUrl, imdbRating }
    } else {
      entry.outcome = 'no-values'
    }
  }
  return { version: 1, source: 'ReelDB', previewedAt: new Date().toISOString(), entries }
}

function readProposals(preview: unknown): ({ movieId: string; imdbId: string } & Values)[] {
  const invalid = () => new MovieMetadataFillError('Invalid metadata preview.')
  if (!isRecord(preview) || preview.version !== 1 || preview.source !== 'ReelDB' || !Array.isArray(preview.entries)) throw invalid()
  validateIds(preview.entries.map(entry => isRecord(entry) ? entry.imdbId : null))
  return preview.entries.flatMap(entry => {
    if (entry.outcome !== 'available' && entry.proposed === null) return []
    const { imdbId, movieId, proposed, stored } = entry
    if (entry.outcome !== 'available' || !isMovieId(movieId)
      || !isRecord(proposed) || !isRecord(stored)) throw invalid()

    const posterUrl = readReelDbPosterUrl(proposed.posterUrl, imdbId)
    const { imdbRating } = proposed
    if ((posterUrl === null && imdbRating === null)
      || posterUrl !== proposed.posterUrl || (posterUrl !== null && stored.posterUrl !== null)
      || (imdbRating !== null && (!isImdbRating(imdbRating) || normalizeRating(imdbRating) !== imdbRating
        || stored.imdbRating !== null))) throw invalid()

    return [{ movieId, imdbId, posterUrl, imdbRating }]
  })
}

export async function applyMissingMovieMetadata(
  pool: Pool, preview: unknown, saveBackup: (rows: readonly MetadataBackup[]) => Promise<void>,
) {
  const proposals = readProposals(preview)
  if (!proposals.length) {
    await saveBackup([])
    return { written: 0 }
  }
  return withTransaction(pool, async db => {
    // Keep the catalog import/worker lock order. Protect the previous metadata until the backup is written.
    await db.query("SET LOCAL lock_timeout = '10s'")
    await db.query('LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE')
    await db.query('LOCK TABLE film_app.movie_catalog, film_app.movie_metadata IN SHARE ROW EXCLUSIVE MODE')
    const current = await readTargets(db, proposals.map(({ imdbId }) => imdbId))
    const backup: MetadataBackup[] = []
    const changes: typeof proposals = []
    for (const proposal of proposals) {
      const { movieId, imdbId } = proposal
      const row = current.get(imdbId)
      if (!row?.active || row.movieId !== movieId || row.conflict) {
        throw new MovieMetadataFillError(`Catalog identity changed for ${imdbId}. Create a fresh preview.`)
      }

      const posterUrl = row.posterUrl === null ? proposal.posterUrl : null
      const imdbRating = row.imdbRating === null ? proposal.imdbRating : null
      if (posterUrl === null && imdbRating === null) continue
      const previous = row.updatedAt ? { posterUrl: row.posterUrl, imdbRating: row.imdbRating } : null
      backup.push({ movieId, imdbId, previous, updatedAt: row.updatedAt })
      changes.push({ movieId, imdbId, posterUrl, imdbRating })
    }
    if (changes.length) {
      const result = await db.query(`INSERT INTO film_app.movie_metadata AS saved (movie_id, imdb_id, poster_url, imdb_rating)
        SELECT "movieId", "imdbId", "posterUrl", "imdbRating"
        FROM jsonb_to_recordset($1::jsonb) AS r("movieId" text, "imdbId" text, "posterUrl" text, "imdbRating" numeric)
        ON CONFLICT (movie_id) DO UPDATE SET
          poster_url = COALESCE(saved.poster_url, EXCLUDED.poster_url),
          imdb_rating = COALESCE(saved.imdb_rating, EXCLUDED.imdb_rating),
          updated_at = clock_timestamp()
        WHERE saved.imdb_id = EXCLUDED.imdb_id`, [JSON.stringify(changes)])
      if (result.rowCount !== changes.length) {
        throw new MovieMetadataFillError('Unexpected metadata row count. Create a fresh preview.')
      }
    }
    await saveBackup(backup)
    return { written: backup.length }
  })
}
