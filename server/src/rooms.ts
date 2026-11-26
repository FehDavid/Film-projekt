import { randomBytes } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { RoomSnapshot, RoomStage } from '../../shared/rooms.js'
import { RoomError } from './room-input.js'

type Queryable = Pick<Pool, 'query'>
type Viewer = NonNullable<RoomSnapshot['viewer']>
type SnapshotRow = Omit<RoomSnapshot, 'inviteUrl'>

interface LockedRoom {
  id: string
  stage: RoomStage
}

interface Membership extends Viewer {
  code: string
}

const ROOM_CAPACITY = 10

export class Rooms {
  constructor(
    private readonly pool: Pool,
    private readonly publicOrigin: string,
    private readonly publishChange: (code: string, revision: number) => void,
  ) {}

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
      if (room.stage === 'genres') return false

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

  private async snapshot(db: Queryable, code: string, hash: string | null): Promise<RoomSnapshot> {
    const { rows: [room] } = await db.query<SnapshotRow>(
      `SELECT room.code, room.stage, room.revision,
         COALESCE(roster.participants, '[]'::json) AS participants,
         CASE WHEN viewer.id IS NOT NULL THEN json_build_object(
           'id', viewer.id, 'nickname', viewer.nickname, 'role', viewer.role
         ) END AS viewer,
         round.id AS "roundId"
       FROM film_app.rooms AS room
       LEFT JOIN film_app.participants AS viewer ON viewer.room_id = room.id AND viewer.token_hash = $2
       LEFT JOIN film_app.rounds AS round ON round.room_id = room.id AND viewer.id IS NOT NULL
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', member.id, 'nickname', member.nickname, 'role', member.role
         ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants
         FROM film_app.participants AS member
         WHERE member.room_id = room.id AND member.nickname IS NOT NULL AND viewer.id IS NOT NULL
       ) AS roster ON true
       WHERE room.code = $1`,
      [code, hash],
    )
    if (!room) throw new RoomError('ROOM_NOT_FOUND')
    if (hash !== null && !room.viewer) throw new RoomError('AUTH_REQUIRED')

    const invite = new URL('/', this.publicOrigin)
    invite.searchParams.set('room', room.code)
    return { ...room, inviteUrl: invite.toString() }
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
    if (changed) this.publishChange(code, snapshot.revision)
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
