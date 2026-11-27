import { bundledMovieImdbId } from '../../shared/movie-catalog-policy.js'
import { catalog, type Movie } from '../../src/catalog.js'

export function catalogMovieIds(movies: readonly Movie[] = catalog): [movieId: string, imdbId: string][] {
  const ids = movies.map(({ id }): [string, string] => {
    const imdbId = bundledMovieImdbId(id)
    if (!imdbId) throw new Error(`Missing IMDb ID for bundled catalog movie ${id}.`)
    return [id, imdbId]
  })
  if (new Set(ids.map(([, imdbId]) => imdbId)).size !== ids.length) {
    throw new Error('The bundled catalog contains duplicate IMDb IDs.')
  }
  return ids
}
