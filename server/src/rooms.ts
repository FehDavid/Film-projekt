import { randomBytes, randomInt } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { catalogExclusions } from '../../shared/catalog-exclusions.js'
import { firstCatalogYear } from '../../shared/movie-catalog-policy.js'
import type { RoomSnapshot, RoomStage, RoundSnapshot } from '../../shared/rooms.js'
import { roundSize, selectMovies } from '../../src/catalog.js'
import type { Movie, MovieSelection, Preference } from '../../src/catalog.js'
import { getResults } from '../../src/results.js'
import type { Ballot, Vote } from '../../src/results.js'
import type { MovieMetadataStore } from './movie-metadata.js'
import { RoomError } from './room-input.js'

type Queryable = Pick<Pool, 'query'>
type Viewer = NonNullable<RoomSnapshot['viewer']>
type SnapshotRow = Omit<RoomSnapshot, 'inviteUrl' | 'round'> & {
  round: Omit<RoundSnapshot, 'result'> | null
  ballots: Ballot[] | null
}

interface LockedRoom {
  id: string
  stage: RoomStage
}

interface Membership extends Viewer {
  code: string
}

interface RoundEntry {
  id: string
  roundId: string
  preference: Preference | null
  removed: boolean
}

const ROOM_CAPACITY = 10

export class Rooms {
  constructor(
    private readonly pool: Pool,
    private readonly publicOrigin: string,
    private readonly publishChange: (code: string, revision: number) => void,
    private readonly metadata: Pick<MovieMetadataStore, 'enqueue' | 'wake' | 'list'>,
  ) {}

  async startSoloRound(requestId: string, preference: Preference): Promise<MovieSelection> {
    const selection = await this.transaction(async client => {
      await this.lockToken(client, `solo:${requestId}`)
      const { rows: [previous] } = await client.query<{ selection: MovieSelection }>(
        'SELECT selection FROM film_app.solo_movie_rounds WHERE request_id = $1', [requestId],
      )
      if (previous) return previous.selection

      const selection = await this.selectFromCatalog(client, [preference])
      await client.query('INSERT INTO film_app.solo_movie_rounds (request_id, selection) VALUES ($1, $2)',
        [requestId, JSON.stringify(selection)])
      await this.metadata.enqueue(client, selection.movies.map(movie => movie.id))
      return selection
    })
    this.metadata.wake()
    const metadata = await this.metadata.list(selection.movies.map(movie => movie.id))
    return Object.keys(metadata).length ? { ...selection, metadata } : selection
  }

  async create(hash: string): Promise<RoomSnapshot> {
    return this.transaction(async (client) => {
      await this.lockToken(client, hash)
      const existing = await this.membership(client, hash)
      if (existing) {
        if (existing.role !== 'host') throw new RoomError('TOKEN_CONFLICT')
        return this.snapshot(client, existing.code, hash)
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        const code = randomBytes(16).toString('base64url')
        const { rows: [room] } = await client.query<{ id: string }>(
          `INSERT INTO film_app.rooms (code, stage) VALUES ($1, 'lobby')
           ON CONFLICT (code) DO NOTHING RETURNING id`,
          [code],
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

  join(code: string, hash: string, nickname: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      await this.lockToken(client, hash)
      const room = await this.lockRoom(client, code)
      const existing = await this.membership(client, hash)
      if (existing) {
        if (existing.code !== code) throw new RoomError('TOKEN_CONFLICT')
        return false
      }
      if (room.stage !== 'lobby') throw new RoomError('ROOM_STARTED')

      const { rows: [count] } = await client.query<{ total: number }>(
        'SELECT count(*)::int AS total FROM film_app.participants WHERE room_id = $1',
        [room.id],
      )
      if (count.total >= ROOM_CAPACITY) throw new RoomError('ROOM_FULL')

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

  start(code: string, hash: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const host = await this.requireMember(client, code, hash)
      if (host.role !== 'host') throw new RoomError('HOST_ONLY')
      if (room.stage !== 'lobby') return false

      const { rows: named } = await client.query<{ id: string }>(
        'SELECT id FROM film_app.participants WHERE room_id = $1 AND nickname IS NOT NULL',
        [room.id],
      )
      if (!host.nickname || named.length < 2) throw new RoomError('NOT_ENOUGH_PARTICIPANTS')

      const { rows: [round] } = await client.query<{ id: string }>(
        'INSERT INTO film_app.rounds (room_id) VALUES ($1) RETURNING id',
        [room.id],
      )
      await client.query(
        `INSERT INTO film_app.round_participants (round_id, participant_id)
         SELECT $1, id FROM unnest($2::uuid[]) AS participant(id)`,
        [round.id, named.map(({ id }) => id)],
      )
      await client.query(`UPDATE film_app.rooms SET stage = 'genres' WHERE id = $1`, [room.id])
      return true
    })
  }

  submitPreference(code: string, hash: string, preference: Preference): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      const participants = await this.readRoundParticipants(client, room)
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
        [entry.roundId, entry.id, preference.genres, preference.familiarity],
      )
      entry.preference = preference
      await this.completeRoundIfReady(client, room.id, entry.roundId, participants)
      return true
    })
  }

  submitVote(code: string, hash: string, movieId: string, vote: Vote): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const member = await this.requireMember(client, code, hash)
      if (room.stage !== 'movies') throw new RoomError('VOTING_NOT_OPEN')
      const participants = await this.readRoundParticipants(client, room)
      const entry = participants.find(participant => participant.id === member.id)
      if (!entry) throw new RoomError('AUTH_REQUIRED')
      if (entry.removed) throw new RoomError('PARTICIPANT_REMOVED')

      const { rows: movies } = await client.query<{ movieId: string; vote: Vote | null }>(
        `SELECT candidate.movie_id AS "movieId", ballot.vote
         FROM film_app.round_movies AS candidate
         LEFT JOIN film_app.round_votes AS ballot
           ON ballot.round_id = candidate.round_id AND ballot.movie_id = candidate.movie_id
             AND ballot.participant_id = $2
         WHERE candidate.round_id = $1
         ORDER BY candidate.position`,
        [entry.roundId, entry.id],
      )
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
        [entry.roundId, entry.id, movie.movieId, vote],
      )
      return true
    })
  }

  removeRoundParticipant(code: string, hash: string, participantId: string): Promise<RoomSnapshot> {
    return this.mutate(code, hash, async (client) => {
      const room = await this.lockRoom(client, code)
      const host = await this.requireMember(client, code, hash)
      if (host.role !== 'host') throw new RoomError('HOST_ONLY')
      const participants = await this.readRoundParticipants(client, room)
      const entry = participants.find(participant => participant.id === participantId)
      if (!entry || entry.id === host.id) throw new RoomError('PARTICIPANT_NOT_REMOVABLE')
      if (entry.removed) return false
      if (entry.preference || room.stage !== 'genres') throw new RoomError('PARTICIPANT_NOT_REMOVABLE')
      if (participants.filter(participant => !participant.removed).length <= 2) {
        throw new RoomError('NOT_ENOUGH_PARTICIPANTS')
      }

      await client.query(
        `UPDATE film_app.round_participants SET removed_at = now()
         WHERE round_id = $1 AND participant_id = $2`,
        [entry.roundId, entry.id],
      )
      entry.removed = true
      await this.completeRoundIfReady(client, room.id, entry.roundId, participants)
      return true
    })
  }

  private async readRoundParticipants(client: PoolClient, room: LockedRoom): Promise<RoundEntry[]> {
    if (room.stage === 'lobby') throw new RoomError('ROUND_NOT_STARTED')
    const { rows } = await client.query<RoundEntry>(
      `SELECT participant_id AS id, round_id AS "roundId", removed_at IS NOT NULL AS removed,
         CASE WHEN genres IS NOT NULL THEN json_build_object(
           'genres', genres, 'familiarity', familiarity
         ) END AS preference
       FROM film_app.round_participants
       WHERE round_id = (SELECT id FROM film_app.rounds WHERE room_id = $1)`,
      [room.id],
    )
    return rows
  }

  private async completeRoundIfReady(
    client: PoolClient,
    roomId: string,
    roundId: string,
    participants: RoundEntry[],
  ): Promise<void> {
    const preferences = participants.filter(participant => !participant.removed).map(participant => participant.preference)
    if (!preferences.every(preference => preference !== null)) return

    const { movies, expanded } = await this.selectFromCatalog(client, preferences)
    await client.query(
      `INSERT INTO film_app.round_movies (round_id, position, movie_id, movie)
       SELECT $1, position::int, movie ->> 'id', movie
       FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS selected(movie, position)`,
      [roundId, JSON.stringify(movies)],
    )
    await this.metadata.enqueue(client, movies.map(movie => movie.id))
    await client.query('UPDATE film_app.rounds SET expanded = $2 WHERE id = $1', [roundId, expanded])
    await client.query(`UPDATE film_app.rooms SET stage = 'movies' WHERE id = $1`, [roomId])
  }

  private async selectFromCatalog(db: Queryable, preferences: Preference[]): Promise<MovieSelection> {
    const { rows } = await db.query<Movie>(`SELECT id, title, year, duration, genres, familiarity,
      coalesce(synopsis, '') AS synopsis FROM film_app.movie_catalog
      WHERE year >= $1 AND NOT (imdb_id = ANY($2::text[])) ORDER BY id`, [firstCatalogYear, Object.keys(catalogExclusions)])
    const offset = randomInt(2 ** 30)
    const fromDatabase = selectMovies(preferences, offset, rows)
    if (fromDatabase.movies.length === roundSize) return fromDatabase
    const selection = selectMovies(preferences, offset)
    if (selection.movies.length !== roundSize) throw new RoomError('SERVICE_UNAVAILABLE')
    return selection
  }

  private async snapshot(db: Queryable, code: string, hash: string | null): Promise<RoomSnapshot> {
    const { rows: [row] } = await db.query<SnapshotRow>(
      `SELECT room.code, room.stage, room.revision,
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
               'completed', vote_roster.completed, 'total', vote_roster.total)
           END
         ) END AS round,
         ballot_list.ballots
       FROM film_app.rooms AS room
       LEFT JOIN film_app.participants AS viewer ON viewer.room_id = room.id AND viewer.token_hash = $2
       LEFT JOIN film_app.rounds AS round ON round.room_id = room.id AND viewer.id IS NOT NULL
       LEFT JOIN film_app.round_participants AS round_viewer
         ON round_viewer.round_id = round.id AND round_viewer.participant_id = viewer.id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', member.id, 'nickname', member.nickname, 'role', member.role
         ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants
         FROM film_app.participants AS member
         WHERE member.room_id = room.id AND member.nickname IS NOT NULL
           AND viewer.id IS NOT NULL AND round_viewer.removed_at IS NULL
       ) AS roster ON true
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', member.id, 'nickname', member.nickname, 'role', member.role,
           'submitted', entry.genres IS NOT NULL, 'removed', entry.removed_at IS NOT NULL
         ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants
         FROM film_app.round_participants AS entry
         JOIN film_app.participants AS member ON member.id = entry.participant_id
         WHERE entry.round_id = round.id
           AND round_viewer.participant_id IS NOT NULL AND round_viewer.removed_at IS NULL
       ) AS round_roster ON true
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
         SELECT count(*) FILTER (WHERE vote_count = movie_list.movie_count AND vote_count > 0)::int AS completed,
           count(*)::int AS total
         FROM (
           SELECT count(ballot.movie_id) AS vote_count
           FROM film_app.round_participants AS voter
           LEFT JOIN film_app.round_votes AS ballot
             ON ballot.round_id = voter.round_id AND ballot.participant_id = voter.participant_id
           WHERE voter.round_id = round.id AND voter.removed_at IS NULL AND room.stage = 'movies'
             AND round_viewer.participant_id IS NOT NULL AND round_viewer.removed_at IS NULL
           GROUP BY voter.participant_id
         ) AS ballot_sizes
       ) AS vote_roster ON true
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
             AND vote_roster.total > 0 AND vote_roster.completed = vote_roster.total
           GROUP BY member.id
         ) AS entry
       ) AS ballot_list ON true
       WHERE room.code = $1`,
      [code, hash],
    )
    if (!row) throw new RoomError('ROOM_NOT_FOUND')
    const { round, ballots, ...room } = row
    if (hash !== null && !room.viewer) throw new RoomError('AUTH_REQUIRED')

    const invite = new URL('/', this.publicOrigin)
    invite.searchParams.set('room', room.code)
    const metadata = round?.movies.length ? await this.metadata.list(round.movies.map(movie => movie.id), db) : undefined
    return {
      ...room,
      round: round && { ...round, ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
        result: ballots === null ? null : getResults(round.movies, ballots) },
      inviteUrl: invite.toString(),
    }
  }

  private async lockRoom(client: PoolClient, code: string): Promise<LockedRoom> {
    const { rows: [room] } = await client.query<LockedRoom>(
      'SELECT id, stage FROM film_app.rooms WHERE code = $1 FOR UPDATE',
      [code],
    )
    if (!room) throw new RoomError('ROOM_NOT_FOUND')
    return room
  }

  private async lockToken(client: PoolClient, hash: string): Promise<void> {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [hash])
  }

  private async membership(db: Queryable, hash: string): Promise<Membership | undefined> {
    const { rows: [member] } = await db.query<Membership>(
      `SELECT member.id, member.role, member.nickname, room.code
       FROM film_app.participants AS member
       JOIN film_app.rooms AS room ON room.id = member.room_id
       WHERE member.token_hash = $1`,
      [hash],
    )
    return member
  }

  private async requireMember(db: Queryable, code: string, hash: string): Promise<Membership> {
    const member = await this.membership(db, hash)
    if (member?.code !== code) throw new RoomError('AUTH_REQUIRED')
    return member
  }

  private async mutate(
    code: string,
    hash: string,
    change: (client: PoolClient) => Promise<boolean>,
  ): Promise<RoomSnapshot> {
    const { changed, snapshot } = await this.transaction(async (client) => {
      const changed = await change(client)
      if (changed) {
        await client.query('UPDATE film_app.rooms SET revision = revision + 1 WHERE code = $1', [code])
      }
      return { changed, snapshot: await this.snapshot(client, code, hash) }
    })
    if (changed) {
      this.publishChange(code, snapshot.revision)
      if (snapshot.stage === 'movies' && snapshot.round?.voting?.nextMovieId === snapshot.round?.movies[0]?.id) {
        this.metadata.wake()
      }
    }
    return snapshot
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    let discardClient = false
    try {
      await client.query('BEGIN')
      const result = await operation(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch {
        discardClient = true
      }
      throw error
    } finally {
      client.release(discardClient)
    }
  }
}
