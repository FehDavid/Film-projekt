import type { Pool } from 'pg'

type FailureReason = 'request' | 'title' | 'poster' | 'rating'
type FieldFailure = Extract<FailureReason, 'poster' | 'rating'>

interface MetadataValues {
  posterUrl: string | null
  imdbRating: number | null
}

type ReelDbResult =
  | { kind: 'title'; values: MetadataValues; invalidFields: FieldFailure[]; plot: string | null }
  | { kind: 'invalid-title' }
  | { kind: 'request-error'; status?: number; retryAfter?: string | null }

interface SyncOptions {
  pool: Pick<Pool, 'query'>
  movies: readonly (readonly [movieId: string, imdbId: string])[]
  apiKey: string
  fetcher?: typeof fetch
}

interface SyncSummary {
  posters: number
  ratings: number
  failures: { movieId: string; reason: FailureReason; status?: number }[]
}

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

function readPosterUrl(poster: unknown, imdbId: string): string | null {
  if (poster === `https://image.reeldb.io/${imdbId}.jpg`) return poster
  if (typeof poster !== 'string' || poster !== poster.trim()) return null
  const match = tmdbPoster.exec(poster)
  return match ? `https://image.tmdb.org/t/p/w500/${match[1]}` : null
}

// A missing rating is null. A malformed rating is undefined.
function readImdbRating(ratings: unknown): number | null | undefined {
  if (ratings == null) return null
  if (!isRecord(ratings)) return undefined
  if (ratings.imdb == null) return null
  if (!isRecord(ratings.imdb)) return undefined
  const { rating } = ratings.imdb
  if (rating == null) return null
  return typeof rating === 'number' && Number.isFinite(rating) && rating >= 1 && rating <= 10 ? rating : undefined
}

export async function requestReelDbMetadata(
  imdbId: string,
  apiKey: string,
  fetcher: typeof fetch,
  shutdown?: AbortSignal,
): Promise<ReelDbResult> {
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

  const posterUrl = readPosterUrl(data.poster, imdbId)
  const rating = readImdbRating(data.ratings)
  const invalidFields: FieldFailure[] = []
  if (posterUrl === null && data.poster != null) invalidFields.push('poster')
  if (rating === undefined) invalidFields.push('rating')
  const plot = typeof data.plot === 'string' ? data.plot.trim().slice(0, 6000) : ''
  return { kind: 'title', values: { posterUrl, imdbRating: rating ?? null }, invalidFields,
    plot: plot && !/^(?:n\/a|unknown|no (?:plot|overview)[.!]?)$/i.test(plot) ? plot : null }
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

export async function syncMovieMetadata({ pool, movies, apiKey, fetcher = fetch }: SyncOptions): Promise<SyncSummary> {
  const movieIds = new Set<string>()
  const imdbIds = new Set<string>()
  for (const [movieId, imdbId] of movies) {
    if (!/^tt[0-9]{7,}$/.test(imdbId) || imdbId !== imdbId.trim() || movieIds.has(movieId) || imdbIds.has(imdbId)) {
      throw new Error('Invalid IMDb mapping for the movie catalog.')
    }
    movieIds.add(movieId)
    imdbIds.add(imdbId)
  }

  const summary: SyncSummary = { posters: 0, ratings: 0, failures: [] }
  for (const [movieId, imdbId] of movies) {
    const result = await requestReelDbMetadata(imdbId, apiKey, fetcher)
    if (result.kind === 'request-error') {
      const { status } = result
      summary.failures.push(status === undefined ? { movieId, reason: 'request' } : { movieId, reason: 'request', status })
      if (status === 401 || status === 403 || status === 429) break
      continue
    }
    if (result.kind === 'invalid-title') {
      summary.failures.push({ movieId, reason: 'title' })
      continue
    }

    const { posterUrl, imdbRating } = result.values
    for (const reason of result.invalidFields) summary.failures.push({ movieId, reason })
    if (posterUrl === null && imdbRating === null) continue

    await writeMovieMetadata(pool, movieId, imdbId, result.values)

    if (posterUrl !== null) summary.posters++
    if (imdbRating !== null) summary.ratings++
  }
  return summary
}
