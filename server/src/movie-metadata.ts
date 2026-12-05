import { BadRequestException, Controller, Get, Header, Inject, Logger, Query } from '@nestjs/common'
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type { MovieMetadata, MovieMetadataById } from '../../shared/movie-metadata.js'
import { saveCatalogEvidence } from './movie-catalog-quality.js'
import { requestReelDbMetadata, writeMovieMetadata } from './movie-metadata-sync.js'

const cacheTtl = "interval '30 days'"
const maxAttempts = 3
const maxRequestedIds = 10
const maxIdLength = 64
const maxTimerDelay = 2_147_483_647
const dayMs = 86_400_000

interface QueuedMovie {
  round_priority: boolean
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

async function enqueueCatalogMetadata(db: Pick<Pool, 'query'>): Promise<void> {
  await db.query(`INSERT INTO film_app.movie_metadata_jobs (movie_id)
    SELECT c.id FROM film_app.movie_catalog c
    LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
    WHERE c.catalog_active AND (m.movie_id IS NULL OR (m.updated_at < now() - ${cacheTtl}
      AND (m.poster_url IS NULL OR m.imdb_rating IS NULL)) OR
      (nullif(btrim(c.synopsis), '') IS NULL AND c.synopsis_source IS NULL AND c.synopsis_issue IS NULL))
    ORDER BY c.id ON CONFLICT (movie_id) DO UPDATE SET attempts = 0, available_at = now()
    WHERE movie_metadata_jobs.attempts >= $1 AND movie_metadata_jobs.available_at <= now()`, [maxAttempts])
}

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
    private readonly prefillCatalog = false,
    private readonly roundOnly = false,
  ) {}

  async list(movieIds: readonly string[], db: Pick<Pool, 'query'> = this.pool): Promise<MovieMetadataById> {
    if (!movieIds.length) return {}
    const { rows } = await db.query<{
      movie_id: string
      poster_url: string | null
      imdb_rating: string | null
      pending: boolean
    }>(`SELECT requested.id AS movie_id, m.poster_url, m.imdb_rating, j.movie_id IS NOT NULL AS pending
      FROM (SELECT DISTINCT unnest($1::text[]) AS id) requested
      LEFT JOIN film_app.movie_catalog c ON c.id = requested.id
      LEFT JOIN film_app.movie_metadata m ON m.movie_id = requested.id AND (c.id IS NULL OR m.imdb_id = c.imdb_id)
      LEFT JOIN film_app.movie_metadata_jobs j ON j.movie_id = requested.id AND j.attempts < $2 AND $3::boolean
        AND (NOT $4::boolean OR j.round_priority)
      WHERE m.movie_id IS NOT NULL OR j.movie_id IS NOT NULL`, [movieIds, maxAttempts, Boolean(this.apiKey), this.roundOnly])

    return Object.fromEntries(rows.map(({ movie_id, poster_url, imdb_rating, pending }) => [
      movie_id,
      {
        posterUrl: poster_url,
        imdbRating: imdb_rating === null ? null : Number(imdb_rating),
        ...(pending ? { pending } : {}),
      },
    ]))
  }

  async enqueue(db: Pick<Pool, 'query'>, movieIds: readonly string[]): Promise<boolean> {
    if (!this.apiKey || !movieIds.length) return false
    const { rowCount } = await db.query(`INSERT INTO film_app.movie_metadata_jobs (movie_id, round_priority)
      SELECT c.id, true FROM film_app.movie_catalog c
      LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
      WHERE c.id = ANY($1::text[]) AND (m.updated_at IS NULL OR m.updated_at < now() - ${cacheTtl})
      ORDER BY c.id
      ON CONFLICT (movie_id) DO UPDATE SET round_priority = true,
        attempts = CASE WHEN movie_metadata_jobs.attempts >= $2 AND movie_metadata_jobs.available_at <= now()
          THEN 0 ELSE movie_metadata_jobs.attempts END,
        available_at = CASE WHEN movie_metadata_jobs.attempts >= $2 AND movie_metadata_jobs.available_at <= now()
          THEN now() ELSE movie_metadata_jobs.available_at END
      WHERE NOT movie_metadata_jobs.round_priority
        OR (movie_metadata_jobs.attempts >= $2 AND movie_metadata_jobs.available_at <= now())`,
    [movieIds, maxAttempts])
    return Boolean(rowCount)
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
    if (this.prefillCatalog) await enqueueCatalogMetadata(this.pool)
    while (this.active) {
      this.wakeRequested = false
      const next = await this.claim()
      if ('waitMs' in next) {
        const wait = next.waitMs ?? (this.prefillCatalog ? 30_000 : null)
        if (!this.wakeRequested && wait !== null) this.schedule(wait)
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
      const { rows: [movie] } = await db.query<QueuedMovie>(`SELECT j.movie_id, c.imdb_id, j.attempts, j.round_priority,
          m.updated_at >= now() - ${cacheTtl} AND (
            nullif(btrim(c.synopsis), '') IS NOT NULL OR c.synopsis_source IS NOT NULL
            OR c.synopsis_issue IS NOT NULL OR (NOT $2::boolean AND c.synopsis_recovery_status IS DISTINCT FROM 'queued')) AS warm,
          ceil(extract(epoch FROM GREATEST(j.available_at, j.leased_until) - clock_timestamp()) * 1000)::float8 AS wait_ms
        FROM film_app.movie_metadata_jobs j
        JOIN film_app.movie_catalog c ON c.id = j.movie_id
        LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
        WHERE j.attempts < $1 AND (c.catalog_active OR j.round_priority) AND (NOT $3::boolean OR j.round_priority)
        ORDER BY (GREATEST(j.available_at, j.leased_until) <= now()) DESC,
          CASE WHEN GREATEST(j.available_at, j.leased_until) <= now() THEN j.round_priority ELSE false END DESC,
          CASE WHEN GREATEST(j.available_at, j.leased_until) <= now() THEN c.synopsis_recovery_pilot ELSE false END DESC,
          GREATEST(j.available_at, j.leased_until), j.movie_id
        LIMIT 1 FOR UPDATE OF j`, [maxAttempts, this.prefillCatalog, this.roundOnly])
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
              WHERE requested_at > now() - interval '1 minute' ORDER BY requested_at DESC LIMIT 1 OFFSET $1),
            (SELECT requested_at + interval '24 hours' FROM film_app.reeldb_requests
              ORDER BY requested_at DESC LIMIT 1 OFFSET $2)
          ) - clock_timestamp())) * 1000))::float8 AS wait_ms
        FROM film_app.reeldb_request_gate WHERE singleton`, movie.round_priority ? [49, 999] : [39, 899])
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
    const plot = result.kind === 'title' ? result.plot : null
    const evidence = result.kind === 'title' && (result.evidence.genres?.length || result.evidence.duration !== null)
      ? result.evidence : null
    let values: MovieMetadata | undefined
    if (status === 404 || status === 410) {
      values = { posterUrl: null, imdbRating: null }
    } else if (result.kind === 'title' && (!result.invalidFields.length || result.values.posterUrl !== null
      || result.values.imdbRating !== null)) {
      values = result.values
    }

    await this.inTransaction(async db => {
      if (values || plot || evidence) {
        const claimed = await db.query(values
          ? 'DELETE FROM film_app.movie_metadata_jobs WHERE movie_id = $1 AND lease_token = $2'
          : 'SELECT 1 FROM film_app.movie_metadata_jobs WHERE movie_id = $1 AND lease_token = $2 FOR UPDATE', [movie_id, token])
        if (!claimed.rowCount) return
        if (values) await writeMovieMetadata(db, movie_id, imdb_id, values)
        if (evidence) await saveCatalogEvidence(db, movie_id, imdb_id, evidence)
        if (values || plot) await db.query(`UPDATE film_app.movie_catalog
          SET synopsis_source = $3, synopsis_issue = CASE WHEN $3::text IS NULL THEN 'missing-source' END
          WHERE id = $1 AND imdb_id = $2 AND nullif(btrim(synopsis), '') IS NULL AND synopsis_source IS NULL
            AND (synopsis_issue IS NULL OR ($3::text IS NOT NULL AND synopsis_issue IN ('missing-source', 'source-lookup-failed')))`, [movie_id, imdb_id, plot])
        if (values) return
      }

      let cooldown = 0
      if (result.kind === 'request-error' && result.status === 429) cooldown = retryAfterMs(result.retryAfter)
      if (status === 401 || status === 403) cooldown = 300_000
      if (cooldown > 0) {
        await db.query(`UPDATE film_app.reeldb_request_gate SET cooldown_until =
          GREATEST(cooldown_until, clock_timestamp() + $1::double precision * interval '1 millisecond') WHERE singleton`,
        [cooldown])
      }
      const exhausted = attempts + 1 >= maxAttempts
      const delay = exhausted ? dayMs : 10_000 * (attempts + 1)
      const updated = await db.query(`UPDATE film_app.movie_metadata_jobs SET attempts = attempts + 1,
        available_at = clock_timestamp() + $3::double precision * interval '1 millisecond',
        lease_token = NULL, leased_until = NULL WHERE movie_id = $1 AND lease_token = $2`,
      [movie_id, token, Math.max(delay, cooldown)])
      if (updated.rowCount && exhausted) {
        await db.query(`UPDATE film_app.movie_catalog SET synopsis_issue = 'source-lookup-failed'
          WHERE id = $1 AND imdb_id = $2 AND synopsis_recovery_status = 'queued'
            AND nullif(btrim(synopsis), '') IS NULL AND synopsis_source IS NULL AND synopsis_issue IS NULL`, [movie_id, imdb_id])
      }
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
