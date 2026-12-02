import { genres, type Familiarity, type Genre, type Movie } from './movie-types.js'

export function isMovieId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isGenre(value: unknown): value is Genre {
  return typeof value === 'string' && Object.hasOwn(genres, value)
}

export function isFamiliarity(value: unknown): value is Familiarity {
  return value === 'known' || value === 'hidden' || value === 'any'
}

export function isMovie(value: unknown): value is Movie {
  if (!isRecord(value)) return false
  const { id, title, year, duration, genres: movieGenres, familiarity, synopsis } = value
  return isMovieId(id)
    && typeof title === 'string' && title.trim().length > 0
    && typeof year === 'number' && Number.isSafeInteger(year) && year > 0
    && (duration === null || (typeof duration === 'number' && Number.isSafeInteger(duration) && duration > 0))
    && Array.isArray(movieGenres) && movieGenres.length > 0 && movieGenres.every(isGenre)
    && (familiarity === 'known' || familiarity === 'hidden')
    && typeof synopsis === 'string'
}

export function isMovieMetadataById(value: unknown): boolean {
  return isRecord(value) && Object.entries(value).every(([id, entry]) =>
    isMovieId(id) && isRecord(entry) && (entry.posterUrl === null || typeof entry.posterUrl === 'string')
    && (entry.imdbRating === null || (typeof entry.imdbRating === 'number' && Number.isFinite(entry.imdbRating)))
    && (entry.pending === undefined || typeof entry.pending === 'boolean'),
  )
}
