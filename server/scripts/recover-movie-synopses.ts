import { parseArgs } from 'node:util'
import { makePool } from '../src/database.js'
import { maxSynopsisRecoveryBatch, recoverMovieSynopsisSources } from '../src/movie-synopsis-recovery.js'

async function recover(): Promise<void> {
  const { values } = parseArgs({ options: {
    apply: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, limit: { type: 'string' }, remaining: { type: 'boolean' },
  } })
  const apply = Boolean(values.apply)
  if ((apply && values['dry-run']) || (values.remaining && values.limit !== undefined)
    || (apply && !values.remaining && values.limit === undefined)) {
    throw new Error('Use --apply with --limit for the pilot, or use --remaining after the pilot. Omit --apply for a dry run.')
  }
  const limit = values.limit === undefined ? maxSynopsisRecoveryBatch : Number(values.limit)
  if (values.limit !== undefined && !/^\d+$/.test(values.limit)) {
    throw new Error('The --limit value must be a whole number.')
  }
  const url = apply ? process.env.MIGRATION_DATABASE_URL : process.env.DATABASE_URL
  if (!url) throw new Error(apply ? 'MIGRATION_DATABASE_URL is required to enqueue recovery.' : 'DATABASE_URL is required.')
  const pool = makePool(url, apply ? 'MIGRATION_DATABASE_URL' : 'DATABASE_URL')
  try {
    const movies = await recoverMovieSynopsisSources(pool, values.remaining ? { apply, remaining: true } : { apply, limit })
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', batch: values.remaining ? 'remaining' : 'pilot',
      selected: movies.length, movies }, null, 2))
  } finally {
    await pool.end()
  }
}

void recover().catch((error: unknown) => {
  const usageError = error instanceof Error && !('code' in error)
  console.error(usageError ? error.message : 'Could not recover movie sources. Check the database and run the migrations.')
  process.exitCode = 1
})
