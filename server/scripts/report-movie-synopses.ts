import { makePool } from '../src/database.js'

async function report(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL is required.')
  const pool = makePool(databaseUrl)
  try {
    const { rows: [coverage] } = await pool.query(`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE nullif(btrim(synopsis), '') IS NOT NULL)::int AS complete
      FROM film_app.movie_catalog`)
    const { rows: missing } = await pool.query(`SELECT imdb_id, title, year,
      COALESCE(synopsis_issue, CASE WHEN synopsis_source IS NULL THEN
        CASE WHEN jobs.attempts >= 3 THEN 'source-lookup-failed' ELSE 'waiting-for-source' END
        ELSE 'waiting-for-generation' END) AS reason
      FROM film_app.movie_catalog c LEFT JOIN film_app.movie_metadata_jobs jobs ON jobs.movie_id = c.id
      WHERE nullif(btrim(synopsis), '') IS NULL ORDER BY imdb_id`)
    console.log(JSON.stringify({ ...coverage, missing }, null, 2))
  } finally {
    await pool.end()
  }
}

void report().catch(() => {
  console.error('Could not read synopsis coverage. Check DATABASE_URL and run the migrations.')
  process.exitCode = 1
})
