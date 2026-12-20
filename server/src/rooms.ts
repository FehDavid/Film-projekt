import { randomBytes, randomInt } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { withTransaction } from './database-transaction.js'
import { ErrorMonitor } from './error-monitor.js'
import { selectFromCatalog } from './catalog-selection.js'
import type { RoomSnapshot, RoomStage, StartRoomRequest } from '../../shared/rooms.js'
import { recentMovieLimit } from '../../src/movie-types.js'
import type { MovieSelection, Preference } from '../../src/catalog.js'
import type { Vote } from '../../src/results.js'
import { RoomMaintenance } from './room-maintenance.js'
import { recordVote } from './room-voting.js'
import { readRoomSnapshot } from './room-snapshot.js'
import type { MovieMetadataStore } from './movie-metadata.js'
import { RoomError } from './room-input.js'

type Queryable = Pick<Pool, 'query'>
type Viewer = NonNullable<RoomSnapshot['viewer']>

interface LockedRoom {
  id: string
  stage: RoomStage
  revision: number
  requiresStartRevision: boolean
}

interface Membership extends Viewer {
  code: string
}

type RoomMutation = boolean | 'metadata-queued' | 'member-only'

interface RoundEntry {
  id: string
  preference: Preference | null
  removed: boolean
}

const ROOM_CAPACITY = 10

function randomJoinCode() {
  return Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join('')
}

export class Rooms {
  private readonly maintenance: RoomMaintenance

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
  ) {
    this.maintenance = new RoomMaintenance(pool, {
      expireMembers: async (client, room, roundId, members) => {
        const metadataQueued = await this.applyDepartures(client, room, roundId, members, 'timeout')
        if (metadataQueued === null) return null
        return { revision: await this.bumpRevision(client, room.code), metadataQueued }
      },
      notifyDepartures: (code, hashes, revision, queued) => this.notifyDepartures(code, hashes, revision, queued),
      disconnectRoom: code => this.connections.disconnectRoom?.(code),
    })
  }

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

      const selection = await selectFromCatalog(client, [preference], excludeMovieIds)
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
    this.notifyDepartures(code, [hash], revision, Boolean(metadataQueued))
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
    this.notifyDepartures(code, [departed.hash], snapshot.revision)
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

  maintain(monitor = new ErrorMonitor()): Promise<boolean> {
    return this.maintenance.run(monitor)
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
      return recordVote(client, room, hash, roundId, movieId, vote)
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

  private notifyDepartures(code: string, hashes: string[], revision: number, metadataQueued = false) {
    for (const hash of hashes) this.connections.disconnectMember?.(code, hash)
    this.publishChange(code, revision)
    if (metadataQueued) this.metadata.wake()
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
    const { movies, expanded } = await selectFromCatalog(client, preferences, recent.map(m => m.movieId))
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

  private snapshot(db: Queryable, code: string, hash: string | null): Promise<RoomSnapshot> {
    return readRoomSnapshot(db, code, hash, this.publicOrigin, this.metadata)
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
