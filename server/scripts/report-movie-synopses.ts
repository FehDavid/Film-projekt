import { makePool } from '../src/database.js'
import { reportMovieSynopses } from '../src/movie-synopsis-recovery.js'

async function report(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) throw new Error('DATABASE_URL is required.')
  const pool = makePool(databaseUrl)
  try {
    console.log(JSON.stringify(await reportMovieSynopses(pool), null, 2))
  } finally {
    await pool.end()
  }
}

void report().catch(() => {
  console.error('Could not read synopsis coverage. Check DATABASE_URL and run the migrations.')
  process.exitCode = 1
})
