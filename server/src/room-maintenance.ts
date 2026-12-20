import type { Pool, PoolClient } from 'pg'
import type { RoomRole, RoomStage } from '../../shared/rooms.js'
import { withTransaction } from './database-transaction.js'
import type { ErrorMonitor } from './error-monitor.js'

type DepartingMember = { id: string; role: RoomRole; hash: string }
type ActiveRoom = { id: string; code: string; stage: RoomStage }
type MaintenanceCandidate = { id: string; roundId: string }

interface MaintenanceActions {
  expireMembers(client: PoolClient, room: ActiveRoom, roundId: string, members: DepartingMember[]):
    Promise<{ revision: number; metadataQueued: boolean } | null>
  notifyDepartures(code: string, hashes: string[], revision: number, metadataQueued: boolean): void
  disconnectRoom(code: string): void
}

const MAINTENANCE_BATCH_SIZE = 25
const RETENTION_MAX_BATCHES = 5
const RETENTION_BUDGET_MS = 5_000

export class RoomMaintenance {
  private presenceCursor: string | null = null

  constructor(private readonly pool: Pool, private readonly actions: MaintenanceActions) {}

  async run(monitor: ErrorMonitor): Promise<boolean> {
    let overdue: boolean
    try {
      await this.maintainPresence(monitor)
    } finally {
      overdue = await this.sweepExpired()
    }
    return overdue
  }

  private async sweepExpired(): Promise<boolean> {
    const deadline = performance.now() + RETENTION_BUDGET_MS
    for (let batch = 0; batch < RETENTION_MAX_BATCHES && performance.now() < deadline; batch++) {
      const { expired, soloCount, archivedCount } = await withTransaction(this.pool, async client => {
        await client.query("SET LOCAL statement_timeout = '1s'; SET LOCAL lock_timeout = '500ms'")
        const { rows: expired } = await client.query<{ code: string }>(
          `SELECT code, film_app.purge_room(id) FROM (
             SELECT id, code FROM film_app.rooms WHERE expires_at <= statement_timestamp()
             ORDER BY expires_at, id LIMIT $1 FOR UPDATE SKIP LOCKED
           ) AS expired_rooms`, [MAINTENANCE_BATCH_SIZE],
        )

        const { rowCount: soloCount } = await client.query(
          `DELETE FROM film_app.solo_movie_rounds WHERE request_id IN (
             SELECT request_id FROM film_app.solo_movie_rounds WHERE expires_at <= statement_timestamp()
             ORDER BY expires_at, request_id LIMIT $1 FOR UPDATE SKIP LOCKED
           )`, [MAINTENANCE_BATCH_SIZE],
        )
        const { rowCount: archivedCount } = await client.query(
          `SELECT film_app.purge_superseded_round(id) FROM (
             SELECT archived.id FROM film_app.rounds AS archived
             JOIN film_app.rooms AS room ON room.id = archived.room_id
             WHERE archived.superseded_at <= statement_timestamp() - interval '24 hours'
             ORDER BY archived.superseded_at, archived.id LIMIT $1 FOR UPDATE OF room SKIP LOCKED
           ) AS expired_rounds`, [MAINTENANCE_BATCH_SIZE],
        )
        return { expired, soloCount, archivedCount }
      })
      for (const room of expired) this.actions.disconnectRoom(room.code)
      if (expired.length < MAINTENANCE_BATCH_SIZE && soloCount !== MAINTENANCE_BATCH_SIZE &&
          archivedCount !== MAINTENANCE_BATCH_SIZE) break
    }

    const { rows: [{ overdue }] } = await this.pool.query<{ overdue: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM film_app.rooms WHERE expires_at < statement_timestamp() - interval '5 minutes')
         OR EXISTS (SELECT 1 FROM film_app.solo_movie_rounds WHERE expires_at < statement_timestamp() - interval '5 minutes')
         OR EXISTS (SELECT 1 FROM film_app.rounds WHERE superseded_at < statement_timestamp() - interval '24 hours 5 minutes')
         AS overdue`,
    )
    return overdue
  }

  private async maintainPresence(monitor: ErrorMonitor): Promise<void> {
    // Start after the previous batch, wrapping around even if every attempt failed.
    const { rows } = await this.pool.query<MaintenanceCandidate>(
      `WITH stale_rooms AS MATERIALIZED (
         SELECT DISTINCT member.room_id FROM film_app.participants AS member
         WHERE member.left_at IS NULL AND member.last_seen_at <= now() - interval '5 minutes'
       )
       SELECT room.id, round.id AS "roundId"
       FROM film_app.rooms AS room
       JOIN stale_rooms ON stale_rooms.room_id = room.id
       JOIN film_app.rounds AS round ON round.room_id = room.id AND round.superseded_at IS NULL
       CROSS JOIN LATERAL (
         SELECT count(*) AS total FROM film_app.round_movies WHERE round_id = round.id
       ) AS candidates
       CROSS JOIN LATERAL (
         SELECT bool_or(NOT ballot.completed) AS unfinished,
           bool_or(member.left_at IS NULL AND member.last_seen_at <= now() - interval '5 minutes'
             AND (member.role = 'host' OR NOT ballot.completed)) AS departed
         FROM film_app.round_participants AS entry
         JOIN film_app.participants AS member ON member.id = entry.participant_id
         CROSS JOIN LATERAL (
           SELECT candidates.total > 0 AND count(*) = candidates.total AS completed
           FROM film_app.round_votes WHERE round_id = round.id AND participant_id = entry.participant_id
         ) AS ballot
         WHERE entry.round_id = round.id AND entry.removed_at IS NULL
       ) AS roster
       WHERE room.stage IN ('genres', 'movies') AND room.expires_at > now()
         AND roster.unfinished AND roster.departed
       ORDER BY (room.id <= $1::uuid), room.id LIMIT $2`, [this.presenceCursor, MAINTENANCE_BATCH_SIZE],
    )
    this.presenceCursor = rows.at(-1)?.id ?? null
    for (const candidate of rows) {
      try {
        const update = await this.maintainRoom(candidate)
        if (!update) continue
        const { code, departed, revision, metadataQueued } = update
        this.actions.notifyDepartures(code, departed.map(member => member.hash), revision, metadataQueued)
      } catch {
        monitor.reportRoomFailure(candidate.id)
      }
    }
  }

  private async maintainRoom({ id, roundId }: MaintenanceCandidate) {
    return withTransaction(this.pool, async client => {
      const { rows: [room] } = await client.query<ActiveRoom>(
        `SELECT id, code, stage FROM film_app.rooms
         WHERE id = $1 AND stage IN ('genres', 'movies') AND expires_at > clock_timestamp()
         FOR UPDATE SKIP LOCKED`, [id],
      )
      if (!room) return

      // Recheck the selected round and heartbeat in a fresh statement under the room lock.
      await client.query("SET LOCAL lock_timeout = '500ms'")
      const departed = await this.departedMembers(client, roundId)
      if (!departed.length) return
      const change = await this.actions.expireMembers(client, room, roundId, departed)
      if (change) return { code: room.code, departed, ...change }
    })
  }

  private async departedMembers(client: PoolClient, roundId: string): Promise<DepartingMember[]> {
    // Lock each stale participant so a concurrent heartbeat is rechecked before departure.
    const { rows } = await client.query<DepartingMember>(
      `SELECT member.id, member.role, member.token_hash AS hash
       FROM film_app.round_participants AS entry
       JOIN film_app.participants AS member ON member.id = entry.participant_id
       JOIN film_app.rounds AS round ON round.id = entry.round_id AND round.superseded_at IS NULL
       CROSS JOIN LATERAL (SELECT count(*) AS total FROM film_app.round_movies WHERE round_id = $1) AS candidates
       CROSS JOIN LATERAL (
         SELECT count(*) AS total FROM film_app.round_votes WHERE round_id = $1 AND participant_id = member.id
       ) AS ballot
       WHERE entry.round_id = $1 AND entry.removed_at IS NULL AND member.left_at IS NULL
         AND member.last_seen_at <= statement_timestamp() - interval '5 minutes'
         AND (member.role = 'host' OR candidates.total = 0 OR ballot.total < candidates.total)
       ORDER BY member.id FOR UPDATE OF member`, [roundId],
    )
    return rows
  }
}
