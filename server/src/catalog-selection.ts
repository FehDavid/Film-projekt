import { randomInt } from 'node:crypto'
import type { Pool } from 'pg'
import { letterboxdYears, firstCatalogYear, minimumFeatureMinutes } from '../../shared/movie-catalog-policy.js'
import { roundSize, selectMovies, type Movie, type MovieSelection, type Preference } from '../../src/catalog.js'
import { RoomError } from './room-input.js'

type CatalogCandidate = Movie & { imdbId: string }

const classicIds = [...letterboxdYears].filter(([, year]) => year < firstCatalogYear).map(([id]) => id)

export async function selectFromCatalog(
  db: Pick<Pool, 'query'>,
  preferences: Preference[],
  excludeMovieIds: readonly string[] = [],
): Promise<MovieSelection> {
  const complete = `FROM film_app.movie_catalog c
    JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
    WHERE c.catalog_active AND (c.year >= $1 OR c.imdb_id = ANY($2::text[])) AND c.duration >= $3
      AND c.title ~ '[^[:space:]]' AND c.synopsis ~ '[^[:space:]]'
      AND length(c.imdb_id) <= 64 AND m.poster_url IS NOT NULL AND m.imdb_rating BETWEEN 1 AND 10`
  const args = [firstCatalogYear, classicIds, minimumFeatureMinutes]
  const candidates = `SELECT c.id, c.imdb_id AS "imdbId",
    c.title, c.year, c.duration, c.genres, c.familiarity, '' AS synopsis ${complete}`
  const requested = [...new Set(preferences.flatMap(p => p.genres))]
  const offset = randomInt(2 ** 30)
  const select = async (byGenre: boolean) => {
    const { rows } = await db.query<CatalogCandidate>(
      `${candidates}${byGenre ? ' AND c.genres && $4::text[]' : ''} ORDER BY c.id`,
      byGenre ? [...args, requested] : args,
    )
    return selectMovies(preferences, offset, rows, excludeMovieIds)
  }
  // The picker only uses unrelated genres after exhausting eligible matches.
  // Rerun with the same offset when exclusions leave too few matching films.
  let selection = await select(requested.length > 0)
  if (requested.length && selection.movies.length < roundSize) selection = await select(false)
  if (selection.movies.length !== roundSize) throw new RoomError('NOT_ENOUGH_MOVIES')

  const { rows: details } = await db.query<{ id: string; synopsis: string }>(
    `SELECT c.id, c.synopsis ${complete} AND c.id = ANY($4::text[])`,
    [...args, selection.movies.map(movie => movie.id)],
  )
  if (details.length !== roundSize) throw new RoomError('NOT_ENOUGH_MOVIES')
  const descriptions = new Map(details.map(movie => [movie.id, movie.synopsis]))
  for (const movie of selection.movies) movie.synopsis = descriptions.get(movie.id)!
  return selection
}
