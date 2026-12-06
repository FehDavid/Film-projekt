import type { Pool } from 'pg'
import type { requestReelDbMetadata } from './movie-metadata-sync.js'

// The caller holds the singleton gate row lock in this transaction.
export async function reserveReelDbRequest(db: Pick<Pool, 'query'>, roundPriority = false): Promise<number> {
  await db.query("DELETE FROM film_app.reeldb_requests WHERE requested_at <= now() - interval '24 hours'")
  const { rows: [{ wait_ms: waitMs }] } = await db.query<{ wait_ms: number }>(`SELECT GREATEST(0, ceil(extract(epoch FROM (
      GREATEST(
        cooldown_until,
        (SELECT requested_at + interval '1 minute' FROM film_app.reeldb_requests
          WHERE requested_at > now() - interval '1 minute' ORDER BY requested_at DESC LIMIT 1 OFFSET $1),
        (SELECT requested_at + interval '24 hours' FROM film_app.reeldb_requests
          ORDER BY requested_at DESC LIMIT 1 OFFSET $2)
      ) - clock_timestamp())) * 1000))::float8 AS wait_ms
    FROM film_app.reeldb_request_gate WHERE singleton`, roundPriority ? [49, 999] : [39, 899])
  if (waitMs === 0) await db.query('INSERT INTO film_app.reeldb_requests (requested_at) VALUES (clock_timestamp())')
  return waitMs
}

function retryAfterMs(header: string | null | undefined): number {
  if (!header) return 60_000
  const delay = /^\d+$/.test(header) ? Number(header) * 1_000 : Date.parse(header) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, Math.min(delay, Number.MAX_SAFE_INTEGER / 10)) : 60_000
}

export async function applyReelDbCooldown(
  db: Pick<Pool, 'query'>, result: Awaited<ReturnType<typeof requestReelDbMetadata>>,
): Promise<number> {
  if (result.kind !== 'request-error') return 0
  const cooldown = result.status === 429 ? retryAfterMs(result.retryAfter)
    : result.status === 401 || result.status === 403 ? 300_000 : 0
  if (cooldown > 0) {
    await db.query(`UPDATE film_app.reeldb_request_gate SET cooldown_until =
      GREATEST(cooldown_until, clock_timestamp() + $1::double precision * interval '1 millisecond') WHERE singleton`, [cooldown])
  }
  return cooldown
}
