import type { Pool } from 'pg'
import { readCatalogEvidence, type CatalogEvidence } from './movie-catalog-quality.js'

export type FieldFailure = 'poster' | 'rating'

interface MetadataValues {
  posterUrl: string | null
  imdbRating: number | null
}

type ReelDbResult =
  | { kind: 'title'; values: MetadataValues; invalidFields: FieldFailure[]; plot: string | null; evidence: CatalogEvidence }
  | { kind: 'invalid-title' }
  | { kind: 'request-error'; status?: number; retryAfter?: string | null }

const requestTimeout = 8_000
const tmdbPoster = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|w500)\/([a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp))$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requestTitle(fetcher: typeof fetch, imdbId: string, apiKey: string, shutdown?: AbortSignal): Promise<Response> {
  const url = new URL('https://api.reeldb.io/v1/title')
  url.search = new URLSearchParams({ imdb: imdbId, append: 'ratings', apikey: apiKey }).toString()
  const timeout = AbortSignal.timeout(requestTimeout)
  return fetcher(url, {
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: shutdown ? AbortSignal.any([timeout, shutdown]) : timeout,
  })
}

export function isReelDbImdbId(imdbId: unknown): imdbId is string {
  return typeof imdbId === 'string' && /^tt[0-9]{7,62}$/.test(imdbId)
}

export function readReelDbPosterUrl(poster: unknown, imdbId: string): string | null {
  if (poster === `https://image.reeldb.io/${imdbId}.jpg`) return poster
  if (typeof poster !== 'string' || poster !== poster.trim()) return null
  const match = tmdbPoster.exec(poster)
  return match ? `https://image.tmdb.org/t/p/w500/${match[1]}` : null
}

export function isImdbRating(rating: unknown): rating is number {
  return typeof rating === 'number' && Number.isFinite(rating) && rating >= 1 && rating <= 10
}

// A missing rating is null. A malformed rating is undefined.
function readImdbRating(ratings: unknown): number | null | undefined {
  if (ratings == null) return null
  if (!isRecord(ratings)) return undefined
  if (ratings.imdb == null) return null
  if (!isRecord(ratings.imdb)) return undefined
  const { rating } = ratings.imdb
  if (rating == null) return null
  return isImdbRating(rating) ? rating : undefined
}

function readSynopsisSource(value: unknown): string | null {
  if (typeof value !== 'string' || value.includes('\0')) return null
  const text = value.trim()
  if (!text || /^(?:n\/a|unknown|not available|no (?:plot|overview|description)(?: available)?)[.!]?$/i.test(text)) return null
  return text.slice(0, 6000)
}

export async function requestReelDbMetadata(
  imdbId: string,
  apiKey: string,
  fetcher: typeof fetch,
  shutdown?: AbortSignal,
): Promise<ReelDbResult> {
  if (!isReelDbImdbId(imdbId)) return { kind: 'invalid-title' }
  let data: unknown
  try {
    const response = await requestTitle(fetcher, imdbId, apiKey, shutdown)
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      return { kind: 'request-error', status: response.status, retryAfter: response.headers.get('Retry-After') }
    }
    data = await response.json()
  } catch {
    return { kind: 'request-error' }
  }
  if (!isRecord(data) || !isRecord(data.ids) || data.ids.imdb !== imdbId || data.type !== 'movie') {
    return { kind: 'invalid-title' }
  }

  const posterUrl = readReelDbPosterUrl(data.poster, imdbId)
  const rating = readImdbRating(data.ratings)
  const invalidFields: FieldFailure[] = []
  if (posterUrl === null && data.poster != null) invalidFields.push('poster')
  if (rating === undefined) invalidFields.push('rating')
  return { kind: 'title', values: { posterUrl, imdbRating: rating ?? null }, invalidFields,
    plot: readSynopsisSource(data.description) ?? readSynopsisSource(data.plot),
    evidence: readCatalogEvidence(data.genres, data.runtime) }
}

export async function writeMovieMetadata(
  pool: Pick<Pool, 'query'>,
  movieId: string,
  imdbId: string,
  { posterUrl, imdbRating }: MetadataValues,
): Promise<void> {
  // Preserve cached fields when ReelDB has no fresh value for the same title.
  await pool.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (movie_id) DO UPDATE SET
        imdb_id = EXCLUDED.imdb_id,
        poster_url = CASE WHEN movie_metadata.imdb_id = EXCLUDED.imdb_id
          THEN COALESCE(EXCLUDED.poster_url, movie_metadata.poster_url) ELSE EXCLUDED.poster_url END,
        imdb_rating = CASE WHEN movie_metadata.imdb_id = EXCLUDED.imdb_id
          THEN COALESCE(EXCLUDED.imdb_rating, movie_metadata.imdb_rating) ELSE EXCLUDED.imdb_rating END,
        updated_at = now()`, [movieId, imdbId, posterUrl, imdbRating])
}
