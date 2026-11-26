import { makePool } from '../src/database.js'
import { catalogMovieIds } from '../src/movie-imdb-ids.js'
import { syncMovieMetadata } from '../src/movie-metadata-sync.js'

async function main(): Promise<void> {
  const databaseUrl = process.env.MIGRATION_DATABASE_URL?.trim()
  const tmdbAccessToken = process.env.TMDB_ACCESS_TOKEN?.trim()
  const omdbApiKey = process.env.OMDB_API_KEY?.trim()
  if (!databaseUrl || !tmdbAccessToken || !omdbApiKey) {
    console.error('Configure MIGRATION_DATABASE_URL, TMDB_ACCESS_TOKEN, and OMDB_API_KEY in server/.env.')
    process.exitCode = 1
    return
  }

  const movies = catalogMovieIds()
  const pool = makePool(databaseUrl, 'MIGRATION_DATABASE_URL')
  pool.on('error', () => console.error('An idle metadata database connection was lost.'))
  try {
    await pool.query('SELECT 1 FROM film_app.movie_metadata LIMIT 0')
    const summary = await syncMovieMetadata({ pool, movies, credentials: { tmdbAccessToken, omdbApiKey } })
    console.log(`Checked ${movies.length} films. Received ${summary.posters} posters and ${summary.ratings} IMDb ratings.`)
    for (const { movieId, source } of summary.failures) console.warn(`${source} lookup failed for ${movieId}.`)
    if (summary.failures.length > 0) process.exitCode = 1
  } finally {
    await pool.end()
  }
}

void main().catch(() => {
  console.error('Movie metadata sync failed. Check the catalog mapping, migration database connection, and schema.')
  process.exitCode = 1
})
