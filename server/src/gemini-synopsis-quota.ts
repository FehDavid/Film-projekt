import type { PoolClient } from 'pg'

export interface GeminiSynopsisQuota {
  requestsPerMinute: number
  requestsPerDay: number
}

type QuotaDatabase = Pick<PoolClient, 'query'>

// The synopsis worker holds its advisory lock across quota checks and reservations.
export async function getGeminiQuotaWait(db: QuotaDatabase, quota: GeminiSynopsisQuota, dailySlots = 1): Promise<number> {
  const { rows: [result] } = await db.query<{ wait_ms: number }>(`WITH pacific_clock AS (
      SELECT statement_timestamp() AS checked_at,
        date_trunc('day', statement_timestamp() AT TIME ZONE 'America/Los_Angeles') AS local_day
    ), quota_window AS (
      SELECT checked_at, local_day AT TIME ZONE 'America/Los_Angeles' AS day_start,
        (local_day + interval '1 day') AT TIME ZONE 'America/Los_Angeles' AS next_day
      FROM pacific_clock
    )
    SELECT ceil(1000 * GREATEST(
      CASE WHEN (SELECT count(*) FROM film_app.gemini_synopsis_requests
        WHERE requested_at >= day_start AND requested_at < next_day) + $3::int > $2::int
        THEN extract(epoch FROM next_day - checked_at) ELSE 0 END,
      COALESCE((SELECT extract(epoch FROM requested_at + interval '1 minute' - checked_at)
        FROM film_app.gemini_synopsis_requests WHERE requested_at > checked_at - interval '1 minute'
        ORDER BY requested_at DESC LIMIT 1 OFFSET ($1::int - 1)), 0)
    ))::float8 AS wait_ms FROM quota_window`, [quota.requestsPerMinute, quota.requestsPerDay, dailySlots])
  return result.wait_ms
}

export async function recordGeminiSynopsisRequest(db: QuotaDatabase): Promise<void> {
  await db.query(`WITH prune AS (
      DELETE FROM film_app.gemini_synopsis_requests WHERE requested_at < statement_timestamp() - interval '48 hours'
    ) INSERT INTO film_app.gemini_synopsis_requests (requested_at) VALUES (statement_timestamp())`)
}
