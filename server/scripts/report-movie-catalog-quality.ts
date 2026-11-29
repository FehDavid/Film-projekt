import { makePool } from '../src/database.js'
import { readMovieCatalogQuality } from '../src/movie-catalog-quality.js'

async function report(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required.')
  const pool = makePool(url)
  try {
    console.log(JSON.stringify(await readMovieCatalogQuality(pool), null, 2))
  } finally {
    await pool.end()
  }
}

void report().catch(() => {
  console.error('Could not read catalog quality. Check DATABASE_URL and run the migrations.')
  process.exitCode = 1
})
