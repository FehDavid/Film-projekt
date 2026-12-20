import { randomBytes, randomInt } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { withTransaction } from './database-transaction.js'
import { ErrorMonitor } from './error-monitor.js'
import { letterboxdYears, firstCatalogYear, minimumFeatureMinutes } from '../../shared/movie-catalog-policy.js'
import type { RoomSnapshot, RoomStage, RoundSnapshot, StartRoomRequest } from '../../shared/rooms.js'
import { roundSize, selectMovies } from '../../src/catalog.js'
import { recentMovieLimit } from '../../src/movie-types.js'
import type { Movie, MovieSelection, Preference } from '../../src/catalog.js'
import { getResults } from '../../src/results.js'
import type { Ballot, Vote } from '../../src/results.js'
import type { MovieMetadataStore } from './movie-metadata.js'
import { RoomError } from './room-input.js'

type Queryable = Pick<Pool, 'query'>
type CatalogCandidate = Movie & { imdbId: string }
type Viewer = NonNullable<RoomSnapshot['viewer']>
type SnapshotRow = Omit<RoomSnapshot, 'inviteUrl' | 'round' | 'joinCode'> & {
  joinCode: string | null
  round: Omit<RoundSnapshot, 'result'> | null
  ballots: Ballot[] | null
}

interface LockedRoom {
  id: string
  stage: RoomStage
  revision: number
  requiresStartRevision: boolean
}

interface Membership extends Viewer {
  code: string
}

type DepartingMember = Pick<Membership, 'id' | 'role'> & { hash: string }
type MaintenanceCandidate = { id: string; roundId: string }
type RoomMutation = boolean | 'metadata-queued' | 'member-only'

interface RoundEntry {
  id: string
  preference: Preference | null
  removed: boolean
}

interface VoteContext {
  currentRound: boolean
  participantId: string | null
  removed: boolean
  movies: { movieId: string; vote: Vote | null }[]
}

const ROOM_CAPACITY = 10
const MAINTENANCE_BATCH_SIZE = 25
const RETENTION_MAX_BATCHES = 5
const RETENTION_BUDGET_MS = 5_000

const classicIds = [...letterboxdYears].filter(([, year]) => year < firstCatalogYear).map(([id]) => id)

function randomJoinCode() {
  return Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join('')
}

export class Rooms {
  private presenceCursor: string | null = null

  constructor(
    private readonly pool: Pool,
    private readonly publicOrigin: string,
    private readonly publishChange: (code: string, revision: number, memberHash?: string) => void,
    private readonly metadata: Pick<MovieMetadataStore, 'enqueue' | 'wake' | 'list'>,
    private readonly connections: {
      disconnectRoom?: (code: string) => void
      disconnectMember?: (code: string, hash: string) => void
    } = {},
    private readonly generateJoinCode = randomJoinCode,
  ) {}

  async startSoloRound(requestId: string, preference: Preference, excludeMovieIds: readonly string[] = []): Promise<MovieSelection> {
    const { selection, metadataQueued } = await withTransaction(this.pool, async client => {
      await this.lockToken(client, `solo:${requestId}`)
      const { rows: [previous] } = await client.query<{ selection: MovieSelection }>(
        `WITH expired AS (
           DELETE FROM film_app.solo_movie_rounds WHERE request_id = $1 AND expires_at <= statement_timestamp()
         )
         SELECT selection FROM film_app.solo_movie_rounds WHERE request_id = $1 AND expires_at > statement_timestamp()`,
        [requestId],
      )
      if (previous) return { selection: previous.selection, metadataQueued: false }

      const selection = await this.selectFromCatalog(client, [preference], excludeMovieIds)
      await client.query('INSERT INTO film_app.solo_movie_rounds (request_id, selection) VALUES ($1, $2)',
        [requestId, JSON.stringify(selection)])
      const metadataQueued = await this.metadata.enqueue(client, selection.movies.map(movie => movie.id))
      return { selection, metadataQueued }
    })
    if (metadataQueued) this.metadata.wake()
    const metadata = await this.metadata.list(selection.movies.map(movie => movie.id))
    return Object.keys(metadata).length ? { ...selection, metadata } : selection
  }

  async create(hash: string): Promise<RoomSnapshot> {
    return withTransaction(this.pool, async (client) => {
      await this.lockToken(client, hash)
      const existing = await this.membership(client, hash, true)
      if (existing) {
        if (existing.role !== 'host') throw new RoomError('TOKEN_CONFLICT')
        return this.snapshot(client, existing.code, hash)
      }

      for (let attempt = 0; attempt < 10; attempt++) {
        const code = randomBytes(16).toString('base64url')
        const { rows: [room] } = await client.query<{ id: string }>(
          `INSERT INTO film_app.rooms (code, join_code, stage) VALUES ($1, $2, 'lobby')
           ON CONFLICT DO NOTHING RETURNING id`,
          [code, this.generateJoinCode()],
        )
        if (!room) continue

        await client.query(
          `INSERT INTO film_app.participants (room_id, role, token_hash) VALUES ($1, 'host', $2)`,
          [room.id, hash],
        )
        return this.snapshot(client, code, hash)
      }

      throw new RoomError('SERVICE_UNAVAILABLE')
    })
  }

  get(code: string, hash: string | null): Promise<RoomSnapshot> {
    return this.snapshot(this.pool, code, hash)
  }

  async authenticate(code: string, hash: string): Promise<void> {
    await this.requireMember(this.pool, code, hash)
  }

  async touchPresence(code: string, hash: string): Promise<void> {
    const { rows: [{ found, authorized }] } = await this.pool.query<{ found: boolean; authorized: boolean }>(
      `WITH active_room AS (
         SELECT id FROM film_app.rooms WHERE code = $1 AND expires_at > statement_timestamp()
       ), active_member AS (
         SELECT member.id FROM film_app.participants AS member
         JOIN active_room ON active_room.id = member.room_id WHERE member.token_hash = $2 AND member.left_at IS NULL
       ), touched AS (
         UPDATE film_app.participants AS member SET last_seen_at = statement_timestamp()
         FROM active_member WHERE member.id = active_member.id AND member.left_at IS NULL
           AND (member.last_seen_at IS NULL OR member.last_seen_at <= statement_timestamp() - interval '30 seconds')
       )
       SELECT EXISTS (SELECT 1 FROM active_room) AS found, EXISTS (SELECT 1 FROM active_member) AS authorized`, [code, hash],
    )
    if (!found) throw new RoomError('ROOM_NOT_FOUND')
    if (!authorized) throw new RoomError('AUTH_REQUIRED')
  }

  async leave(code: string, hash: string): Promise<void> {
    const { revision, metadataQueued } = await withTransaction(this.pool, async client => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      const { rows: [round] } = await client.query<{ id: string }>(
        'SELECT id FROM film_app.rounds WHERE room_id = $1 AND superseded_at IS NULL', [room.id],
      )
      const metadataQueued = await this.applyDepartures(client, room, round?.id, [member], 'leave')
      return { revision: await this.bumpRevision(client, code), metadataQueued }
    })
    this.connections.disconnectMember?.(code, hash)
    this.publishChange(code, revision)
    if (metadataQueued) this.metadata.wake()
  }

  async removeLobbyParticipant(code: string, hash: string, revision: number, participantId: string): Promise<RoomSnapshot> {
    const { departed, snapshot } = await withTransaction(this.pool, async client => {
      const room = await this.lockRoom(client, code)
      const host = await this.requireMember(client, code, hash)
      if (host.role !== 'host') throw new RoomError('HOST_ONLY')
      if (room.stage !== 'lobby') throw new RoomError('ROOM_STARTED')
      if (room.revision !== revision) throw new RoomError('ROOM_CHANGED')

      const { rows: [departed] } = await client.query<{ hash: string }>(
        `UPDATE film_app.participants SET left_at = now()
         WHERE room_id = $1 AND id = $2 AND role = 'guest' AND left_at IS NULL
         RETURNING token_hash AS hash`, [room.id, participantId],
      )
      if (!departed) throw new RoomError('PARTICIPANT_NOT_REMOVABLE')
      await this.bumpRevision(client, code, true)
      return { departed, snapshot: await this.snapshot(client, code, hash) }
    })
    this.connections.disconnectMember?.(code, departed.hash)
    this.publishChange(code, snapshot.revision)
    return snapshot
  }

  closeRound(code: string, hash: string, roundId: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async client => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      if (member.role !== 'host') throw new RoomError('HOST_ONLY')
      await this.requireCurrentRound(client, room, roundId)
      if (room.stage === 'closed' || (room.stage === 'movies' && await this.isRoundFinished(client, roundId))) return false

      await client.query(`UPDATE film_app.rooms SET stage = 'closed' WHERE id = $1`, [room.id])
      return true
    })
  }

  async deleteRoom(code: string, hash: string): Promise<void> {
    await withTransaction(this.pool, async client => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      if (member.role !== 'host') throw new RoomError('HOST_ONLY')
      await client.query('SELECT film_app.purge_room($1)', [room.id])
    })
    this.connections.disconnectRoom?.(code)
  }

  async maintain(monitor = new ErrorMonitor()): Promise<boolean> {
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
      for (const room of expired) this.connections.disconnectRoom?.(room.code)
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
        for (const member of departed) this.connections.disconnectMember?.(code, member.hash)
        this.publishChange(code, revision)
        if (metadataQueued) this.metadata.wake()
      } catch {
        monitor.reportRoomFailure(candidate.id)
      }
    }
  }

  private async maintainRoom({ id, roundId }: MaintenanceCandidate) {
    return withTransaction(this.pool, async client => {
      const { rows: [room] } = await client.query<Pick<LockedRoom, 'id' | 'stage'> & { code: string }>(
        `SELECT id, code, stage FROM film_app.rooms
         WHERE id = $1 AND stage IN ('genres', 'movies') AND expires_at > clock_timestamp()
         FOR UPDATE SKIP LOCKED`, [id],
      )
      if (!room) return

      // Recheck the selected round and heartbeat in a fresh statement under the room lock.
      await client.query("SET LOCAL lock_timeout = '500ms'")
      const departed = await this.departedMembers(client, roundId)
      if (!departed.length) return
      const metadataQueued = await this.applyDepartures(client, room, roundId, departed, 'timeout')
      if (metadataQueued === null) return
      const revision = await this.bumpRevision(client, room.code)
      return { code: room.code, departed, revision, metadataQueued }
    })
  }

  async resolveJoinCode(joinCode: string): Promise<string> {
    if (!/^[A-Za-z]{4}$/.test(joinCode)) throw new RoomError('INVALID_INPUT')
    const { rows: [room] } = await this.pool.query<{ code: string }>(
      'SELECT code FROM film_app.rooms WHERE join_code = $1 AND expires_at > statement_timestamp()',
      [joinCode.toUpperCase()],
    )
    if (!room) throw new RoomError('ROOM_NOT_FOUND')
    return room.code
  }

  join(code: string, hash: string, nickname: string, admit?: () => void): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      await this.lockToken(client, hash)
      const room = await this.lockRoom(client, code)
      const existing = await this.membership(client, hash, true)
      if (existing) {
        if (existing.code !== code) throw new RoomError('TOKEN_CONFLICT')
        return false
      }
      if (room.stage !== 'lobby') throw new RoomError('ROOM_STARTED')

      const { rows: [count] } = await client.query<{ total: number }>(
        'SELECT count(*)::int AS total FROM film_app.participants WHERE room_id = $1 AND left_at IS NULL',
        [room.id],
      )
      if (count.total >= ROOM_CAPACITY) throw new RoomError('ROOM_FULL')

      admit?.()
      await client.query(
        `INSERT INTO film_app.participants (room_id, role, nickname, token_hash)
         VALUES ($1, 'guest', $2, $3)`,
        [room.id, nickname, hash],
      )
      return true
    })
  }

  rename(code: string, hash: string, nickname: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      if (member.nickname === nickname) return false
      if (room.stage !== 'lobby') throw new RoomError('ROOM_STARTED')

      await client.query('UPDATE film_app.participants SET nickname = $1 WHERE id = $2', [nickname, member.id])
      return true
    })
  }

  start(code: string, hash: string, selection: StartRoomRequest | null): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const host = await this.requireMember(client, code, hash)
      if (host.role !== 'host') throw new RoomError('HOST_ONLY')
      if (selection && room.revision !== selection.revision) throw new RoomError('ROOM_CHANGED')
      if (room.stage !== 'lobby') return false

      if (!selection) {
        if (room.requiresStartRevision) throw new RoomError('ROOM_CHANGED')
        const { rowCount } = await client.query(
          'SELECT 1 FROM film_app.rounds WHERE room_id = $1 AND superseded_at IS NOT NULL LIMIT 1',
          [room.id],
        )
        if (rowCount) throw new RoomError('ROOM_CHANGED')
      }
      const guestIds = selection?.participantIds ?? null
      const { rows: guests } = await client.query<{ id: string }>(
        `SELECT id FROM film_app.participants
         WHERE room_id = $1 AND role = 'guest' AND nickname IS NOT NULL AND left_at IS NULL
           AND ($2::uuid[] IS NULL OR id = ANY($2))`,
        [room.id, guestIds],
      )
      if (guestIds && guests.length !== guestIds.length) throw new RoomError('INVALID_INPUT')
      if (!host.nickname || !guests.length) throw new RoomError('NOT_ENOUGH_PARTICIPANTS')

      const { rows: [round] } = await client.query<{ id: string }>(
        'INSERT INTO film_app.rounds (room_id) VALUES ($1) RETURNING id',
        [room.id],
      )
      await client.query(
        `WITH entries AS (
           INSERT INTO film_app.round_participants (round_id, participant_id)
           SELECT $1, id FROM unnest($2::uuid[]) AS participant(id) RETURNING participant_id
         )
         UPDATE film_app.participants SET last_seen_at = GREATEST(last_seen_at, statement_timestamp())
         FROM entries WHERE participants.id = entries.participant_id`,
        [round.id, [host.id, ...guests.map(({ id }) => id)]],
      )
      await client.query(`UPDATE film_app.rooms SET stage = 'genres' WHERE id = $1`, [room.id])
      return true
    })
  }

  restart(code: string, hash: string, roundId: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async client => {
      const room = await this.lockRoom(client, code)
      const host = await this.requireMember(client, code, hash)
      if (host.role !== 'host') throw new RoomError('HOST_ONLY')
      await this.requireCurrentRound(client, room, roundId)

      await client.query('UPDATE film_app.rounds SET superseded_at = now() WHERE id = $1', [roundId])
      await client.query(`UPDATE film_app.rooms SET stage = 'lobby', requires_start_revision = true WHERE id = $1`, [room.id])
      return true
    })
  }

  submitPreference(code: string, hash: string, roundId: string, preference: Preference): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      await this.requireCurrentRound(client, room, roundId)
      if (room.stage === 'closed') throw new RoomError('PREFERENCES_LOCKED')
      const participants = await this.readRoundParticipants(client, roundId)
      const entry = participants.find(participant => participant.id === member.id)
      if (!entry) throw new RoomError('AUTH_REQUIRED')
      if (entry.removed) throw new RoomError('PARTICIPANT_REMOVED')
      if (entry.preference) {
        if (entry.preference.familiarity === preference.familiarity &&
            entry.preference.genres.length === preference.genres.length &&
            entry.preference.genres.every((genre, index) => genre === preference.genres[index])) return false
        throw new RoomError('PREFERENCES_LOCKED')
      }
      if (room.stage === 'movies') throw new RoomError('PREFERENCES_LOCKED')

      await client.query(
        `UPDATE film_app.round_participants SET genres = $3, familiarity = $4
         WHERE round_id = $1 AND participant_id = $2`,
        [roundId, entry.id, preference.genres, preference.familiarity],
      )
      entry.preference = preference
      return await this.completeRoundIfReady(client, room.id, roundId, participants) ? 'metadata-queued' : true
    })
  }

  submitVote(code: string, hash: string, roundId: string, movieId: string, vote: Vote): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      // Read after acquiring the lock so a queued request sees the preceding commit.
      const { participantId, movies } = await this.readVoteContext(client, room, hash, roundId)
      const movie = movies.find(candidate => candidate.movieId === movieId)
      if (!movie) throw new RoomError('MOVIE_NOT_IN_ROUND')
      if (movie.vote === vote) return false
      if (movie.vote !== null) throw new RoomError('VOTE_CONFLICT')
      if (movies.find(candidate => candidate.vote === null) !== movie) {
        throw new RoomError('VOTE_OUT_OF_ORDER')
      }

      await client.query(
        `INSERT INTO film_app.round_votes (round_id, participant_id, movie_id, vote)
         VALUES ($1, $2, $3, $4)`,
        [roundId, participantId, movie.movieId, vote],
      )
      // Only finishing the ballot changes another player's view.
      return movies.some(candidate => candidate !== movie && candidate.vote === null) ? 'member-only' : true
    })
  }

  removeRoundParticipant(code: string, hash: string, roundId: string, participantId: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const host = await this.requireMember(client, code, hash)
      if (host.role !== 'host') throw new RoomError('HOST_ONLY')
      await this.requireCurrentRound(client, room, roundId)
      if (room.stage === 'closed') throw new RoomError('PARTICIPANT_NOT_REMOVABLE')
      const participants = await this.readRoundParticipants(client, roundId)
      const entry = participants.find(participant => participant.id === participantId)
      if (!entry || entry.id === host.id) throw new RoomError('PARTICIPANT_NOT_REMOVABLE')
      if (entry.removed) return false
      if (room.stage === 'movies') {
        const { rows: [ballot] } = await client.query<{ completed: boolean }>(
          `SELECT count(candidate.movie_id) > 0 AND count(vote.movie_id) = count(candidate.movie_id) AS completed
           FROM film_app.round_movies AS candidate
           LEFT JOIN film_app.round_votes AS vote
             ON vote.round_id = candidate.round_id AND vote.movie_id = candidate.movie_id AND vote.participant_id = $2
           WHERE candidate.round_id = $1`,
          [roundId, entry.id],
        )
        if (ballot.completed) throw new RoomError('PARTICIPANT_NOT_REMOVABLE')
      }
      if (participants.filter(participant => !participant.removed).length <= 2) {
        throw new RoomError('NOT_ENOUGH_PARTICIPANTS')
      }

      await client.query(
        `UPDATE film_app.round_participants SET removed_at = now()
         WHERE round_id = $1 AND participant_id = $2`,
        [roundId, entry.id],
      )
      entry.removed = true
      if (room.stage === 'genres' && await this.completeRoundIfReady(client, room.id, roundId, participants)) {
        return 'metadata-queued'
      }
      return true
    })
  }

  private async readVoteContext(client: PoolClient, room: LockedRoom, hash: string, roundId: string) {
    const { rows: [context] } = await client.query<VoteContext>(
      `SELECT round.id IS NOT NULL AS "currentRound", entry.participant_id AS "participantId",
         entry.removed_at IS NOT NULL AS removed,
         COALESCE((
           SELECT json_agg(json_build_object('movieId', candidate.movie_id, 'vote', ballot.vote)
             ORDER BY candidate.position)
           FROM film_app.round_movies AS candidate
           LEFT JOIN film_app.round_votes AS ballot
             ON ballot.round_id = candidate.round_id AND ballot.movie_id = candidate.movie_id
               AND ballot.participant_id = entry.participant_id
           WHERE candidate.round_id = entry.round_id
         ), '[]'::json) AS movies
       FROM film_app.participants AS member
       JOIN film_app.rooms AS room ON room.id = member.room_id
       LEFT JOIN film_app.rounds AS round
         ON round.room_id = room.id AND round.id = $3 AND round.superseded_at IS NULL
       LEFT JOIN film_app.round_participants AS entry
         ON entry.round_id = round.id AND entry.participant_id = member.id
       WHERE room.id = $1 AND member.token_hash = $2 AND member.left_at IS NULL
         AND room.expires_at > clock_timestamp()`,
      [room.id, hash, roundId],
    )
    if (!context) throw new RoomError('AUTH_REQUIRED')
    if (!context.currentRound) throw new RoomError('ROOM_CHANGED')
    if (room.stage !== 'movies') throw new RoomError('VOTING_NOT_OPEN')
    if (!context.participantId) throw new RoomError('AUTH_REQUIRED')
    if (context.removed) throw new RoomError('PARTICIPANT_REMOVED')
    return { participantId: context.participantId, movies: context.movies }
  }

  private async requireCurrentRound(client: PoolClient, room: LockedRoom, roundId: string): Promise<void> {
    const { rowCount } = await client.query(
      'SELECT 1 FROM film_app.rounds WHERE room_id = $1 AND id = $2 AND superseded_at IS NULL',
      [room.id, roundId],
    )
    if (!rowCount) throw new RoomError('ROOM_CHANGED')
  }

  private async isRoundFinished(client: PoolClient, roundId: string): Promise<boolean> {
    const { rows: [{ finished }] } = await client.query<{ finished: boolean }>(
      `SELECT coalesce(bool_and(candidates.total > 0 AND ballot.total = candidates.total), false) AS finished
       FROM film_app.round_participants AS entry
       CROSS JOIN LATERAL (SELECT count(*) AS total FROM film_app.round_movies WHERE round_id = $1) AS candidates
       CROSS JOIN LATERAL (
         SELECT count(*) AS total FROM film_app.round_votes WHERE round_id = $1 AND participant_id = entry.participant_id
       ) AS ballot
       WHERE entry.round_id = $1 AND entry.removed_at IS NULL`, [roundId],
    )
    return finished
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

  private async applyDepartures(
    client: PoolClient,
    room: Pick<LockedRoom, 'id' | 'stage'>,
    roundId: string | undefined,
    departing: readonly Pick<Membership, 'id' | 'role'>[],
    reason: 'leave' | 'timeout',
  ): Promise<boolean | null> {
    // Finished rounds allow explicit departures but no longer expire their members.
    const finished = room.stage === 'closed' ||
      (room.stage === 'movies' && roundId !== undefined && await this.isRoundFinished(client, roundId))
    if (finished && reason === 'timeout') return null
    const ids = departing.map(member => member.id)
    await client.query('UPDATE film_app.participants SET left_at = now() WHERE id = ANY($1::uuid[])', [ids])
    if (finished) return false

    const departingHost = departing.find(member => member.role === 'host')
    if (roundId) {
      const { rowCount } = await client.query(
        `UPDATE film_app.round_participants AS entry SET removed_at = now()
         WHERE entry.round_id = $1 AND entry.participant_id = ANY($2::uuid[]) AND entry.removed_at IS NULL
           AND (NOT $3::boolean OR entry.participant_id IS NOT DISTINCT FROM $4 OR NOT (
             SELECT count(candidate.movie_id) > 0 AND count(vote.movie_id) = count(candidate.movie_id)
             FROM film_app.round_movies AS candidate
             LEFT JOIN film_app.round_votes AS vote
               ON vote.round_id = candidate.round_id AND vote.movie_id = candidate.movie_id
                 AND vote.participant_id = entry.participant_id
             WHERE candidate.round_id = entry.round_id
           ))`, [roundId, ids, reason === 'leave' && room.stage === 'movies', departingHost?.id ?? null],
      )
      if (!departingHost) {
        if (!rowCount) return false
        const participants = await this.readRoundParticipants(client, roundId)
        if (participants.filter(entry => !entry.removed).length >= 2) {
          return room.stage === 'genres' && await this.completeRoundIfReady(client, room.id, roundId, participants)
        }
      }
    } else if (!departingHost) {
      return false
    }

    await client.query(`UPDATE film_app.rooms SET stage = 'closed' WHERE id = $1`, [room.id])
    return false
  }

  private async readRoundParticipants(client: PoolClient, roundId: string): Promise<RoundEntry[]> {
    const { rows } = await client.query<RoundEntry>(
      `SELECT participant_id AS id, removed_at IS NOT NULL AS removed,
         CASE WHEN genres IS NOT NULL THEN json_build_object(
           'genres', genres, 'familiarity', familiarity
         ) END AS preference
       FROM film_app.round_participants
       WHERE round_id = $1`,
      [roundId],
    )
    return rows
  }

  /** Returns whether the transaction queued new metadata work. */
  private async completeRoundIfReady(
    client: PoolClient,
    roomId: string,
    roundId: string,
    participants: RoundEntry[],
  ): Promise<boolean> {
    const preferences = participants.filter(participant => !participant.removed).map(participant => participant.preference)
    if (!preferences.every(preference => preference !== null)) return false

    const { rows: recent } = await client.query<{ movieId: string }>(
      `SELECT m.movie_id AS "movieId"
       FROM film_app.rounds r JOIN film_app.round_movies m ON m.round_id = r.id
       WHERE r.room_id = $1 AND r.superseded_at IS NOT NULL
       ORDER BY r.superseded_at DESC, r.id, m.position LIMIT $2`,
      [roomId, recentMovieLimit],
    )
    const { movies, expanded } = await this.selectFromCatalog(client, preferences, recent.map(m => m.movieId))
    await client.query(
      `INSERT INTO film_app.round_movies (round_id, position, movie_id, movie)
       SELECT $1, position::int, movie ->> 'id', movie
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS selected(movie, position)`,
      [roundId, JSON.stringify(movies)],
    )
    const metadataQueued = await this.metadata.enqueue(client, movies.map(movie => movie.id))
    await client.query('UPDATE film_app.rounds SET expanded = $2 WHERE id = $1', [roundId, expanded])
    await client.query(`UPDATE film_app.rooms SET stage = 'movies' WHERE id = $1`, [roomId])
    return metadataQueued
  }

  private async selectFromCatalog(
    db: Queryable,
    preferences: Preference[],
    excludeMovieIds: readonly string[] = [],
  ): Promise<MovieSelection> {
    const complete = `FROM film_app.movie_catalog c
      JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
      WHERE c.catalog_active AND (c.year >= $1 OR c.imdb_id = ANY($2::text[])) AND c.duration >= $3
        AND c.title ~ '[^[:space:]]' AND c.synopsis ~ '[^[:space:]]'
        AND length(c.imdb_id) <= 64 AND m.poster_url IS NOT NULL AND m.imdb_rating BETWEEN 1 AND 10`
    const args = [firstCatalogYear, classicIds, minimumFeatureMinutes]
    const candidates = `SELECT c.id, c.imdb_id AS "imdbId",
      c.title, c.year, c.duration, c.genres, c.familiarity, '' AS synopsis ${complete}`
    const requested = [...new Set(preferences.flatMap(p => p.genres))]
    const offset = randomInt(2 ** 30)
    const select = async (byGenre: boolean) => {
      const { rows } = await db.query<CatalogCandidate>(
        `${candidates}${byGenre ? ' AND c.genres && $4::text[]' : ''} ORDER BY c.id`,
        byGenre ? [...args, requested] : args,
      )
      return selectMovies(preferences, offset, rows, excludeMovieIds)
    }
    // The picker only uses unrelated genres after exhausting eligible matches.
    // Rerun with the same offset when exclusions leave too few matching films.
    let selection = await select(requested.length > 0)
    if (requested.length && selection.movies.length < roundSize) selection = await select(false)
    if (selection.movies.length !== roundSize) throw new RoomError('NOT_ENOUGH_MOVIES')

    const { rows: details } = await db.query<{ id: string; synopsis: string }>(
      `SELECT c.id, c.synopsis ${complete} AND c.id = ANY($4::text[])`,
      [...args, selection.movies.map(movie => movie.id)],
    )
    if (details.length !== roundSize) throw new RoomError('NOT_ENOUGH_MOVIES')
    const descriptions = new Map(details.map(movie => [movie.id, movie.synopsis]))
    for (const movie of selection.movies) movie.synopsis = descriptions.get(movie.id)!
    return selection
  }

  private async snapshot(db: Queryable, code: string, hash: string | null): Promise<RoomSnapshot> {
    const { rows: [row] } = await db.query<SnapshotRow>(
      `SELECT room.code, room.join_code AS "joinCode", room.stage, room.revision,
         COALESCE(roster.participants, '[]'::json) AS participants,
         CASE WHEN viewer.id IS NOT NULL THEN json_build_object(
           'id', viewer.id, 'nickname', viewer.nickname, 'role', viewer.role
         ) END AS viewer,
         round.id AS "roundId",
         CASE WHEN round_viewer.participant_id IS NOT NULL THEN json_build_object(
           'participants', COALESCE(round_roster.participants, '[]'::json),
           'myPreference', CASE WHEN round_viewer.removed_at IS NULL AND round_viewer.genres IS NOT NULL THEN
             json_build_object('genres', round_viewer.genres, 'familiarity', round_viewer.familiarity)
           END,
           'movies', COALESCE(movie_list.movies, '[]'::jsonb),
           'expanded', round.expanded AND round_viewer.removed_at IS NULL,
           'viewerRemoved', round_viewer.removed_at IS NOT NULL,
           'voting', CASE WHEN room.stage = 'movies' AND round_viewer.removed_at IS NULL THEN
             json_build_object('nextMovieId', movie_list.next_movie_id,
               'completed', round_roster.completed, 'total', round_roster.total)
           END
         ) END AS round,
         ballot_list.ballots
       FROM film_app.rooms AS room
       LEFT JOIN film_app.participants AS viewer
         ON viewer.room_id = room.id AND viewer.token_hash = $2 AND viewer.left_at IS NULL
       LEFT JOIN film_app.rounds AS round
         ON round.room_id = room.id AND round.superseded_at IS NULL AND viewer.id IS NOT NULL
       LEFT JOIN film_app.round_participants AS round_viewer
         ON round_viewer.round_id = round.id AND round_viewer.participant_id = viewer.id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', member.id, 'nickname', member.nickname, 'role', member.role
         ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants
         FROM film_app.participants AS member
         WHERE member.room_id = room.id AND member.nickname IS NOT NULL AND member.left_at IS NULL
           AND viewer.id IS NOT NULL AND round_viewer.removed_at IS NULL
       ) AS roster ON true
       LEFT JOIN LATERAL (
         SELECT jsonb_agg(candidate.movie ORDER BY candidate.position) AS movies,
           (array_agg(candidate.movie_id ORDER BY candidate.position)
             FILTER (WHERE ballot.movie_id IS NULL))[1] AS next_movie_id,
           count(*) AS movie_count
         FROM film_app.round_movies AS candidate
         LEFT JOIN film_app.round_votes AS ballot
           ON ballot.round_id = candidate.round_id AND ballot.movie_id = candidate.movie_id
             AND ballot.participant_id = round_viewer.participant_id
         WHERE candidate.round_id = round.id AND room.stage = 'movies'
           AND round_viewer.participant_id IS NOT NULL AND round_viewer.removed_at IS NULL
       ) AS movie_list ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', member.id, 'nickname', member.nickname, 'role', member.role,
           'submitted', entry.genres IS NOT NULL, 'removed', entry.removed_at IS NOT NULL,
           'voteCompleted', ballot.completed
         ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants,
           count(*) FILTER (WHERE ballot.completed)::int AS completed,
           count(*) FILTER (WHERE entry.removed_at IS NULL)::int AS total
         FROM film_app.round_participants AS entry
         JOIN film_app.participants AS member ON member.id = entry.participant_id
         LEFT JOIN LATERAL (
           SELECT movie_list.movie_count > 0 AND count(*) = movie_list.movie_count AS completed
           FROM film_app.round_votes AS vote
           WHERE vote.round_id = entry.round_id AND vote.participant_id = entry.participant_id
             AND entry.removed_at IS NULL AND room.stage = 'movies'
         ) AS ballot ON true
         WHERE entry.round_id = round.id
           AND round_viewer.participant_id IS NOT NULL AND round_viewer.removed_at IS NULL
       ) AS round_roster ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('name', entry.nickname, 'votes', entry.votes)
           ORDER BY (entry.role = 'host') DESC, entry.joined_at, entry.id) AS ballots
         FROM (
           SELECT member.id, member.nickname, member.role, member.joined_at,
             json_object_agg(ballot.movie_id, ballot.vote) AS votes
           FROM film_app.round_participants AS voter
           JOIN film_app.participants AS member ON member.id = voter.participant_id
           JOIN film_app.round_votes AS ballot
             ON ballot.round_id = voter.round_id AND ballot.participant_id = voter.participant_id
           WHERE voter.round_id = round.id AND voter.removed_at IS NULL
             AND round_roster.total > 0 AND round_roster.completed = round_roster.total
           GROUP BY member.id
         ) AS entry
       ) AS ballot_list ON true
       WHERE room.code = $1 AND room.expires_at > clock_timestamp()`,
      [code, hash],
    )
    if (!row) throw new RoomError('ROOM_NOT_FOUND')
    const { round, ballots, joinCode, ...room } = row
    if (hash !== null && !room.viewer) throw new RoomError('AUTH_REQUIRED')

    const invite = new URL('/', this.publicOrigin)
    invite.searchParams.set('room', room.code)
    const metadata = round?.movies.length ? await this.metadata.list(round.movies.map(movie => movie.id), db) : undefined
    return {
      ...room,
      ...(room.viewer?.role === 'host' && joinCode ? { joinCode } : {}),
      round: round && { ...round, ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
        result: ballots === null ? null : getResults(round.movies, ballots) },
      inviteUrl: invite.toString(),
    }
  }

  private async lockRoom(client: PoolClient, code: string): Promise<LockedRoom> {
    const { rows: [room] } = await client.query<LockedRoom>(
      `SELECT id, stage, revision, requires_start_revision AS "requiresStartRevision"
       FROM film_app.rooms WHERE code = $1 AND expires_at > clock_timestamp() FOR UPDATE`,
      [code],
    )
    if (!room) throw new RoomError('ROOM_NOT_FOUND')
    return room
  }

  private async lockToken(client: PoolClient, hash: string): Promise<void> {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [hash])
  }

  private async membership(db: Queryable, hash: string, includeInactive = false): Promise<Membership | undefined> {
    const { rows: [member] } = await db.query<Membership>(
      `SELECT member.id, member.role, member.nickname, room.code
       FROM film_app.participants AS member
       JOIN film_app.rooms AS room ON room.id = member.room_id
       WHERE member.token_hash = $1 AND ($2 OR (member.left_at IS NULL AND room.expires_at > clock_timestamp()))`,
      [hash, includeInactive],
    )
    return member
  }

  private async requireMember(db: Queryable, code: string, hash: string): Promise<Membership> {
    const member = await this.membership(db, hash)
    if (member?.code !== code) throw new RoomError('AUTH_REQUIRED')
    return member
  }

  private async bumpRevision(client: PoolClient, code: string, renew = false): Promise<number> {
    const { rows: [{ revision }] } = await client.query<{ revision: number }>(
      `UPDATE film_app.rooms SET revision = revision + 1,
         expires_at = CASE WHEN $2 THEN clock_timestamp() + interval '24 hours' ELSE expires_at END
       WHERE code = $1 RETURNING revision`, [code, renew],
    )
    return revision
  }

  private async mutate(
    code: string,
    hash: string,
    change: (client: PoolClient) => Promise<RoomMutation>,
  ): Promise<RoomSnapshot> {
    const { changed, snapshot } = await withTransaction(this.pool, async (client) => {
      const changed = await change(client)
      if (changed) await this.bumpRevision(client, code, true)
      return { changed, snapshot: await this.snapshot(client, code, hash) }
    })
    if (changed) {
      this.publishChange(code, snapshot.revision, changed === 'member-only' ? hash : undefined)
      if (changed === 'metadata-queued') this.metadata.wake()
    }
    return snapshot
  }
}
