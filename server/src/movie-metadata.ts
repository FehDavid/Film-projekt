import { BadRequestException, Controller, Get, Header, Inject, Logger, Query } from '@nestjs/common'
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { MovieMetadata, MovieMetadataById } from '../../shared/movie-metadata.js'
import { requestReelDbMetadata, writeMovieMetadata } from './movie-metadata-sync.js'

const cacheTtl = "interval '30 days'"
const maxAttempts = 3
const maxRequestedIds = 10
const maxIdLength = 64
const maxTimerDelay = 2_147_483_647
const dayMs = 86_400_000

interface QueuedMovie {
  movie_id: string
  imdb_id: string
  attempts: number
  warm: boolean | null
  wait_ms: number
}

interface Claim {
  movie: QueuedMovie
  token: string
}

type ReelDbResult = Awaited<ReturnType<typeof requestReelDbMetadata>>

function movieIdsFromQuery(value: unknown): string[] {
  if (value === undefined) return []
  if (typeof value !== 'string' || value.length > maxRequestedIds * (maxIdLength + 1)) {
    throw new BadRequestException('Invalid movie IDs.')
  }
  const ids = value.split(',')
  if (ids.length > maxRequestedIds || ids.some(id => id.length > maxIdLength || !/^[a-z0-9_-]+$/.test(id))) {
    throw new BadRequestException('Invalid movie IDs.')
  }
  return ids
}

function retryAfterMs(header: string | null | undefined): number {
  if (!header) return 60_000
  const delay = /^\d+$/.test(header) ? Number(header) * 1_000 : Date.parse(header) - Date.now()
  return Number.isFinite(delay) ? Math.max(0, Math.min(delay, Number.MAX_SAFE_INTEGER / 10)) : 60_000
}

export class MovieMetadataStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MovieMetadataStore.name)
  private readonly lifetime = new AbortController()
  private active = false
  private running?: Promise<void>
  private timer?: NodeJS.Timeout
  private wakeRequested = false

  constructor(
    private readonly pool: Pool,
    private readonly apiKey?: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async list(movieIds: readonly string[]): Promise<MovieMetadataById> {
    if (!movieIds.length) return {}
    const { rows } = await this.pool.query<{
      movie_id: string
      poster_url: string | null
      imdb_rating: string | null
      pending: boolean
    }>(`SELECT requested.id AS movie_id, m.poster_url, m.imdb_rating, j.movie_id IS NOT NULL AS pending
      FROM (SELECT DISTINCT unnest($1::text[]) AS id) requested
      LEFT JOIN film_app.movie_catalog c ON c.id = requested.id
      LEFT JOIN film_app.movie_metadata m ON m.movie_id = requested.id AND (c.id IS NULL OR m.imdb_id = c.imdb_id)
      LEFT JOIN film_app.movie_metadata_jobs j ON j.movie_id = requested.id AND j.attempts < $2 AND $3::boolean
      WHERE m.movie_id IS NOT NULL OR j.movie_id IS NOT NULL`, [movieIds, maxAttempts, Boolean(this.apiKey)])

    return Object.fromEntries(rows.map(({ movie_id, poster_url, imdb_rating, pending }) => [
      movie_id,
      {
        posterUrl: poster_url,
        imdbRating: imdb_rating === null ? null : Number(imdb_rating),
        ...(pending ? { pending } : {}),
      },
    ]))
  }

  async enqueue(db: Pick<Pool, 'query'>, movieIds: readonly string[]): Promise<void> {
    if (!this.apiKey || !movieIds.length) return
    await db.query(`INSERT INTO film_app.movie_metadata_jobs (movie_id)
      SELECT c.id FROM film_app.movie_catalog c
      LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
      WHERE c.id = ANY($1::text[]) AND (m.updated_at IS NULL OR m.updated_at < now() - ${cacheTtl})
      ORDER BY c.id
      ON CONFLICT (movie_id) DO UPDATE SET attempts = 0, available_at = now()
      WHERE movie_metadata_jobs.attempts >= $2 AND movie_metadata_jobs.available_at <= now()`,
    [movieIds, maxAttempts])
  }

  onModuleInit(): void {
    this.active = Boolean(this.apiKey)
    this.wake()
  }

  async onModuleDestroy(): Promise<void> {
    this.active = false
    this.lifetime.abort()
    clearTimeout(this.timer)
    await this.running
  }

  wake(): void {
    if (!this.active || !this.apiKey) return
    clearTimeout(this.timer)
    this.timer = undefined
    this.wakeRequested = true
    if (this.running) return

    this.running = this.drain(this.apiKey).catch(() => {
      this.logger.warn('The metadata queue could not be processed.')
      this.schedule(10_000)
    }).finally(() => {
      this.running = undefined
      if (this.wakeRequested) this.wake()
    })
  }

  private schedule(waitMs: number): void {
    if (!this.active) return
    this.timer = setTimeout(() => this.wake(), Math.min(maxTimerDelay, waitMs))
    this.timer.unref()
  }

  private async drain(apiKey: string): Promise<void> {
    while (this.active) {
      this.wakeRequested = false
      const next = await this.claim()
      if ('waitMs' in next) {
        if (!this.wakeRequested && next.waitMs !== null) this.schedule(next.waitMs)
        return
      }
      if (!this.active) return
      const result = await requestReelDbMetadata(next.movie.imdb_id, apiKey, this.fetcher, this.lifetime.signal)
      if (this.active) await this.complete(next, result)
    }
  }

  private claim(): Promise<Claim | { waitMs: number | null }> {
    return this.inTransaction(async db => {
      // Serialize claims and cooldown changes across app instances. The transaction ends before HTTP starts.
      await db.query('SELECT 1 FROM film_app.reeldb_request_gate WHERE singleton FOR UPDATE')
      const { rows: [movie] } = await db.query<QueuedMovie>(`SELECT j.movie_id, c.imdb_id, j.attempts,
          m.updated_at >= now() - ${cacheTtl} AS warm,
          ceil(extract(epoch FROM GREATEST(j.available_at, j.leased_until) - clock_timestamp()) * 1000)::float8 AS wait_ms
        FROM film_app.movie_metadata_jobs j
        JOIN film_app.movie_catalog c ON c.id = j.movie_id
        LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
        WHERE j.attempts < $1
        ORDER BY GREATEST(j.available_at, j.leased_until), j.movie_id
        LIMIT 1 FOR UPDATE OF j`, [maxAttempts])
      if (!movie || movie.wait_ms > 0) return { waitMs: movie?.wait_ms ?? null }

      // An enqueue may race with a concurrent cache refresh. Drop the redundant job before reserving quota.
      if (movie.warm) {
        await db.query('DELETE FROM film_app.movie_metadata_jobs WHERE movie_id = $1', [movie.movie_id])
        return { waitMs: 0 }
      }

      await db.query("DELETE FROM film_app.reeldb_requests WHERE requested_at <= now() - interval '24 hours'")
      const { rows: [gate] } = await db.query<{ wait_ms: number }>(`SELECT GREATEST(0, ceil(extract(epoch FROM (
          GREATEST(
            cooldown_until,
            (SELECT requested_at + interval '1 minute' FROM film_app.reeldb_requests
              WHERE requested_at > now() - interval '1 minute' ORDER BY requested_at DESC LIMIT 1 OFFSET 49),
            (SELECT requested_at + interval '24 hours' FROM film_app.reeldb_requests
              ORDER BY requested_at DESC LIMIT 1 OFFSET 999)
          ) - clock_timestamp())) * 1000))::float8 AS wait_ms
        FROM film_app.reeldb_request_gate WHERE singleton`)
      if (gate.wait_ms > 0) return { waitMs: gate.wait_ms }

      const token = randomUUID()
      await db.query(`UPDATE film_app.movie_metadata_jobs
        SET lease_token = $2, leased_until = clock_timestamp() + interval '30 seconds' WHERE movie_id = $1`,
      [movie.movie_id, token])
      await db.query('INSERT INTO film_app.reeldb_requests (requested_at) VALUES (clock_timestamp())')
      return { movie, token }
    })
  }

  private async complete({ movie, token }: Claim, result: ReelDbResult): Promise<void> {
    const { movie_id, imdb_id, attempts } = movie
    const status = result.kind === 'request-error' ? result.status : undefined
    let values: MovieMetadata | undefined
    if (status === 404 || status === 410) {
      values = { posterUrl: null, imdbRating: null }
    } else if (result.kind === 'title' && (!result.invalidFields.length || result.values.posterUrl !== null
      || result.values.imdbRating !== null)) {
      values = result.values
    }

    await this.inTransaction(async db => {
      if (values) {
        const removed = await db.query('DELETE FROM film_app.movie_metadata_jobs WHERE movie_id = $1 AND lease_token = $2',
          [movie_id, token])
        if (removed.rowCount) await writeMovieMetadata(db, movie_id, imdb_id, values)
        return
      }

      let cooldown = 0
      if (result.kind === 'request-error' && result.status === 429) cooldown = retryAfterMs(result.retryAfter)
      if (status === 401 || status === 403) cooldown = 300_000
      if (cooldown > 0) {
        await db.query(`UPDATE film_app.reeldb_request_gate SET cooldown_until =
          GREATEST(cooldown_until, clock_timestamp() + $1::double precision * interval '1 millisecond') WHERE singleton`,
        [cooldown])
      }
      const delay = attempts + 1 >= maxAttempts ? dayMs : 10_000 * (attempts + 1)
      await db.query(`UPDATE film_app.movie_metadata_jobs SET attempts = attempts + 1,
        available_at = clock_timestamp() + $3::double precision * interval '1 millisecond',
        lease_token = NULL, leased_until = NULL WHERE movie_id = $1 AND lease_token = $2`,
      [movie_id, token, Math.max(delay, cooldown)])
    })
  }

  private async inTransaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect()
    try {
      await db.query('BEGIN')
      const result = await work(db)
      await db.query('COMMIT')
      return result
    } catch (error) {
      await db.query('ROLLBACK').catch(() => {})
      throw error
    } finally {
      db.release()
    }
  }
}

@Controller('api/movies')
export class MovieMetadataController {
  constructor(@Inject(MovieMetadataStore) private readonly metadata: MovieMetadataStore) {}

  @Get('metadata')
  @Header('Cache-Control', 'no-cache')
  list(@Query('ids') ids: unknown): Promise<MovieMetadataById> {
    return this.metadata.list(movieIdsFromQuery(ids))
  }
}
