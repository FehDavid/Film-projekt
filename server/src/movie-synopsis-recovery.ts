import type { Pool } from 'pg'

type RecoveryOptions = { apply: boolean } & ({ remaining?: false; limit: number } | { remaining: true; limit?: never })

interface RecoveryTitle {
  id: string
  imdb_id: string
  title: string
  year: number
}

export const maxSynopsisRecoveryBatch = 20

const legacyCandidates = `SELECT id, imdb_id, title, year FROM film_app.movie_catalog
  WHERE catalog_active AND synopsis_recovery_status = 'eligible' AND nullif(btrim(synopsis), '') IS NULL
    AND synopsis_source IS NULL AND synopsis_issue = 'missing-source'
  ORDER BY imdb_id LIMIT $1`

const synopsisReason = `CASE WHEN nullif(btrim(synopsis), '') IS NOT NULL THEN 'complete' ELSE
  COALESCE(synopsis_issue, CASE WHEN synopsis_source IS NULL THEN
    CASE WHEN jobs.attempts >= 3 THEN 'source-lookup-failed' ELSE 'waiting-for-source' END
  WHEN synopsis_next_attempt_at IS NOT NULL THEN 'generation-retry'
  ELSE 'waiting-for-generation' END) END`
const synopsisSourceAvailable = `nullif(btrim(synopsis_source), '') IS NOT NULL`
const synopsisWithJob = `film_app.movie_catalog c LEFT JOIN film_app.movie_metadata_jobs jobs ON jobs.movie_id = c.id`

async function checkRecoveryPilot(db: Pick<Pool, 'query'>, remaining: boolean): Promise<void> {
  const { rows: [pilot] } = await db.query<{ selected: number; resolved: number; usable: number }>(`
    SELECT count(*)::int AS selected,
      count(*) FILTER (WHERE ${synopsisReason} <> 'waiting-for-source')::int AS resolved,
      count(*) FILTER (WHERE ${synopsisSourceAvailable})::int AS usable
    FROM ${synopsisWithJob} WHERE c.synopsis_recovery_pilot`)
  if (remaining) {
    if (!pilot.selected || pilot.resolved !== pilot.selected || !pilot.usable) {
      throw new Error(`Recovery pilot has ${pilot.resolved}/${pilot.selected} resolved source lookups and ${pilot.usable} usable sources.`)
    }
  } else if (pilot.selected > 0) {
    throw new Error('The recovery pilot is already enrolled. Use the synopsis report to check its results.')
  }
}

export async function recoverMovieSynopsisSources(
  pool: Pool, options: RecoveryOptions,
): Promise<RecoveryTitle[]> {
  const remaining = Boolean(options.remaining)
  const limit = options.remaining ? null : options.limit
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > maxSynopsisRecoveryBatch)) {
    throw new RangeError(`Recovery limit must be between 1 and ${maxSynopsisRecoveryBatch}.`)
  }
  if (!options.apply) {
    await checkRecoveryPilot(pool, remaining)
    return (await pool.query<RecoveryTitle>(legacyCandidates, [limit])).rows
  }

  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    // Match the metadata worker and catalog import lock order.
    await db.query('LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE')
    await checkRecoveryPilot(db, remaining)
    const { rows } = await db.query<RecoveryTitle>(`${legacyCandidates} FOR UPDATE`, [limit])
    if (rows.length > 0) {
      const ids = rows.map(row => row.id)
      await db.query(`INSERT INTO film_app.movie_metadata_jobs (movie_id)
        SELECT unnest($1::text[])
        ON CONFLICT (movie_id) DO UPDATE SET attempts = 0, available_at = now(),
          lease_token = NULL, leased_until = NULL WHERE movie_metadata_jobs.attempts >= 3`, [ids])
      await db.query(`UPDATE film_app.movie_catalog
        SET synopsis_recovery_status = 'queued', synopsis_recovery_pilot = $2, synopsis_issue = NULL
        WHERE id = ANY($1::text[])`, [ids, !remaining])
    }
    await db.query('COMMIT')
    return rows
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    db.release()
  }
}

type SynopsisState = 'complete' | 'missing-source' | 'waiting-for-source' | 'source-lookup-failed'
  | 'waiting-for-generation' | 'generation-retry' | 'generation-failed' | 'review-required'

interface SynopsisReportEntry {
  imdb_id: string
  title: string
  year: number
  reason: SynopsisState
  generation_attempts: number
  next_generation_attempt_at: Date | null
  recovery_status: 'eligible' | 'queued' | null
  recovery_pilot: boolean
  source_available: boolean
}

export async function reportMovieSynopses(pool: Pick<Pool, 'query'>) {
  const { rows } = await pool.query<SynopsisReportEntry>(`SELECT imdb_id, title, year,
      ${synopsisReason} AS reason,
      synopsis_attempts AS generation_attempts, synopsis_next_attempt_at AS next_generation_attempt_at,
      synopsis_recovery_status AS recovery_status, synopsis_recovery_pilot AS recovery_pilot,
      ${synopsisSourceAvailable} AS source_available
    FROM ${synopsisWithJob} WHERE c.catalog_active ORDER BY imdb_id`)
  const missing = rows.filter(row => row.reason !== 'complete')
  const recovery: Record<SynopsisState | 'eligible' | 'selected', number> = {
    eligible: 0, selected: 0, complete: 0, 'missing-source': 0, 'waiting-for-source': 0,
    'source-lookup-failed': 0, 'waiting-for-generation': 0, 'generation-retry': 0,
    'generation-failed': 0, 'review-required': 0,
  }
  const selected = rows.filter(row => row.recovery_status === 'queued')
  recovery.eligible = missing.filter(row => row.recovery_status === 'eligible' && row.reason === 'missing-source').length
  recovery.selected = selected.length
  for (const row of selected) recovery[row.reason] = (recovery[row.reason] ?? 0) + 1
  const pilot = selected.filter(row => row.recovery_pilot)
  const resolved = pilot.filter(row => row.reason !== 'waiting-for-source').length
  const usableSources = pilot.filter(row => row.source_available).length
  const recoveryPilot = {
    selected: pilot.length, resolved, usableSources, ready: resolved === pilot.length && usableSources > 0,
  }
  return { total: rows.length, complete: rows.length - missing.length, missing, recovery, recoveryPilot, recoveryTitles: selected }
}
