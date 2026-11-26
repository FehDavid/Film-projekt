import type { Pool } from 'pg'

type Provider = 'TMDB' | 'OMDb'

interface SyncOptions {
  pool: Pick<Pool, 'query'>
  movies: readonly (readonly [movieId: string, imdbId: string])[]
  credentials: { tmdbAccessToken: string; omdbApiKey: string }
  fetcher?: typeof fetch
}

interface SyncSummary {
  posters: number
  ratings: number
  failures: { movieId: string; source: Provider }[]
}

const posterBase = 'https://image.tmdb.org/t/p/w500'
const requestTimeout = 8_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function requestJson(fetcher: typeof fetch, url: URL, headers: Record<string, string> = {}): Promise<unknown> {
  const response = await fetcher(url, {
    headers: { Accept: 'application/json', ...headers },
    redirect: 'error',
    signal: AbortSignal.timeout(requestTimeout),
  })
  if (!response.ok) throw new Error('Provider request failed.')
  return response.json()
}

async function readPosterUrl(fetcher: typeof fetch, imdbId: string, token: string): Promise<string | null> {
  const url = new URL(`/3/find/${imdbId}`, 'https://api.themoviedb.org')
  url.searchParams.set('external_source', 'imdb_id')
  const data = await requestJson(fetcher, url, { Authorization: `Bearer ${token}` })
  if (!isRecord(data) || !Array.isArray(data.movie_results) || data.movie_results.length > 1) {
    throw new Error('Invalid TMDB movie result.')
  }

  const [movie]: unknown[] = data.movie_results
  if (data.movie_results.length === 0) return null
  if (!isRecord(movie) || ('imdb_id' in movie && movie.imdb_id !== imdbId)) {
    throw new Error('Invalid TMDB movie match.')
  }

  const path = movie.poster_path
  if (path === null) return null
  if (typeof path !== 'string' || path !== path.trim() || !/^\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(path)) {
    throw new Error('Invalid TMDB poster path.')
  }
  return `${posterBase}${path}`
}

async function readImdbRating(fetcher: typeof fetch, imdbId: string, apiKey: string): Promise<number | null> {
  const url = new URL('https://www.omdbapi.com/')
  url.searchParams.set('i', imdbId)
  url.searchParams.set('type', 'movie')
  url.searchParams.set('apikey', apiKey)
  const data = await requestJson(fetcher, url)
  if (!isRecord(data) || data.Response !== 'True' || data.imdbID !== imdbId) {
    throw new Error('Invalid OMDb movie match.')
  }

  const rating = data.imdbRating
  if (rating === 'N/A') return null
  if (typeof rating !== 'string' || rating !== rating.trim() || !/^(?:[1-9](?:\.[0-9])?|10(?:\.0)?)$/.test(rating)) {
    throw new Error('Invalid OMDb IMDb rating.')
  }
  return Number(rating)
}

export async function syncMovieMetadata({ pool, movies, credentials, fetcher = fetch }: SyncOptions): Promise<SyncSummary> {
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
  // Fetch the two sources concurrently for each movie, keeping the number of requests in flight bounded.
  for (const [movieId, imdbId] of movies) {
    const [poster, rating] = await Promise.allSettled([
      readPosterUrl(fetcher, imdbId, credentials.tmdbAccessToken),
      readImdbRating(fetcher, imdbId, credentials.omdbApiKey),
    ])
    if (poster.status === 'rejected') summary.failures.push({ movieId, source: 'TMDB' })
    if (rating.status === 'rejected') summary.failures.push({ movieId, source: 'OMDb' })
    const posterUrl = poster.status === 'fulfilled' ? poster.value : null
    const imdbRating = rating.status === 'fulfilled' ? rating.value : null
    if (posterUrl === null && imdbRating === null) continue

    // Preserve cached fields when their provider has no fresh value for the same title.
    await pool.query(`INSERT INTO film_app.movie_metadata (movie_id, imdb_id, poster_url, imdb_rating)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (movie_id) DO UPDATE SET
        imdb_id = EXCLUDED.imdb_id,
        poster_url = CASE WHEN movie_metadata.imdb_id = EXCLUDED.imdb_id
          THEN COALESCE(EXCLUDED.poster_url, movie_metadata.poster_url) ELSE EXCLUDED.poster_url END,
        imdb_rating = CASE WHEN movie_metadata.imdb_id = EXCLUDED.imdb_id
          THEN COALESCE(EXCLUDED.imdb_rating, movie_metadata.imdb_rating) ELSE EXCLUDED.imdb_rating END,
        updated_at = now()`, [movieId, imdbId, posterUrl, imdbRating])

    if (posterUrl !== null) summary.posters++
    if (imdbRating !== null) summary.ratings++
  }
  return summary
}
