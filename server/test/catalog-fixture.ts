import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { applyExpansion, readExpansionCatalog } from '../src/movie-expansion-apply.js'
import { stopTestPostgres } from './stop-test-postgres.js'

const load = async (name: string) => JSON.parse(await readFile(`outputs/catalog-5000/${name}.json`, 'utf8'))

// Restore only the four catalog tables into an isolated cluster. Never reuse application credentials.
export async function createCatalogFixture(edition: 'before' | 'after') {
  const backup = await load('backup-1797371140942')
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => address && typeof address === 'object' ? resolve(address.port) : reject(new Error('No port')))
    })
  })
  const dir = await mkdtemp(join(tmpdir(), 'film-catalog-'))
  const password = randomBytes(32).toString('hex')
  const cluster = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'), port, password, persistent: false, autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {},
  })
  const admin = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`
  const runtime = `postgresql://film_app_runtime:${randomBytes(32).toString('hex')}@127.0.0.1:${port}/postgres`
  const pool = new Pool({ connectionString: runtime })
  const close = async () => {
    await pool.end()
    await stopTestPostgres(cluster, dir)
  }
  try {
    await cluster.initialise()
    await cluster.start()
    execFileSync(process.execPath, ['server/scripts/migrate.mjs'], {
      env: { ...process.env, MIGRATION_DATABASE_URL: admin, DATABASE_URL: runtime, DATABASE_SSL_CA: '' },
    })
    const seed = new Pool({ connectionString: admin })
    try {
      const tables = { movie_catalog: 'catalog', movie_metadata: 'metadata', movie_catalog_evidence: 'evidence', movie_metadata_jobs: 'jobs' }
      for (const [table, key] of Object.entries(tables)) {
        if (backup[key]) await seed.query(`INSERT INTO film_app.${table}
          SELECT * FROM jsonb_populate_recordset(NULL::film_app.${table}, $1::jsonb)`, [JSON.stringify(backup[key])])
      }
      if (edition === 'after') {
        await applyExpansion(seed, await load('release'), await load('review'), join(dir, 'test-backup.json'))
      }
      for (const table of Object.keys(tables)) await seed.query(`ANALYZE film_app.${table}`)
    } finally { await seed.end() }
    const active = (await readExpansionCatalog(pool)).filter(movie => movie.catalogActive)
    assert.equal(active.length, edition === 'before' ? 1994 : 4991)
    assert.equal(active.filter(m => m.posterUrl && m.imdbRating && m.synopsis).length, edition === 'before' ? 1991 : 4991)
    return { pool, close }
  } catch (error) {
    await close()
    throw error
  }
}
