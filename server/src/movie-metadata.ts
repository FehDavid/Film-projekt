import { BadRequestException, Controller, Get, Header, Inject, Logger, Query } from '@nestjs/common'
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { withTransaction } from './database-transaction.js'
import { isMovieId, maxMovieIdLength } from '../../shared/movie-id.js'
import type { MovieMetadata, MovieMetadataById } from '../../shared/movie-metadata.js'
import { saveCatalogEvidence } from './movie-catalog-quality.js'
import { requestReelDbMetadata, writeMovieMetadata } from './movie-metadata-sync.js'
import { applyReelDbCooldown, reserveReelDbRequest } from './reeldb-quota.js'

const cacheTtl = "interval '30 days'"
const maxAttempts = 3
const maxRequestedIds = 10
const maxTimerDelay = 2_147_483_647
const processingRetryDelay = 10_000
const catalogScanInterval = 15 * 60_000
const idleQueueDelay = 30_000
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
  if (typeof value !== 'string' || value.length > maxRequestedIds * (maxMovieIdLength + 1)) {
    throw new BadRequestException('Invalid movie IDs.')
  }
  const ids = value.split(',')
  if (ids.length > maxRequestedIds || !ids.every(isMovieId)) {
    throw new BadRequestException('Invalid movie IDs.')
  }
  return ids
}

export class MovieMetadataStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MovieMetadataStore.name)
  private readonly lifetime = new AbortController()
  private active = false
  private running?: Promise<void>
  private timer?: { handle: NodeJS.Timeout; kind: 'normal' | 'retry' }
  private wakeRequested = false
  private nextCatalogScanAt = 0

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
    this.wakeRequested = false
    clearTimeout(this.timer?.handle)
    this.timer = undefined
    this.lifetime.abort()
    await this.running
  }

  wake(): void {
    // The retry will pick up all work queued during the mandatory wait.
    if (!this.active || !this.apiKey || this.timer?.kind === 'retry') return
    if (this.running) {
      this.wakeRequested = true
      return
    }
    clearTimeout(this.timer?.handle)
    this.timer = undefined
    this.wakeRequested = false
    this.running = this.drain(this.apiKey).catch(() => {
      if (!this.active) return
      this.wakeRequested = false
      this.logger.warn('The metadata queue could not be processed.')
      this.schedule(processingRetryDelay, 'retry')
    }).finally(() => {
      this.running = undefined
      if (this.wakeRequested) this.wake()
    })
  }

  private schedule(waitMs: number, kind: 'normal' | 'retry' = 'normal'): void {
    if (!this.active) return
    const handle = setTimeout(() => {
      this.timer = undefined
      this.wake()
    }, Math.min(maxTimerDelay, waitMs))
    handle.unref()
    this.timer = { handle, kind }
  }

  private async drain(apiKey: string): Promise<void> {
    while (this.active) {
      this.wakeRequested = false
      // Check between jobs too. Only a successful scan moves the deadline.
      if (this.prefillCatalog && Date.now() >= this.nextCatalogScanAt) {
        await enqueueCatalogMetadata(this.pool)
        if (!this.active) return
        this.nextCatalogScanAt = Date.now() + catalogScanInterval
      }
      const next = await this.claim()
      if ('waitMs' in next) {
        const wait = this.prefillCatalog
          ? Math.min(next.waitMs ?? idleQueueDelay, Math.max(0, this.nextCatalogScanAt - Date.now()))
          : next.waitMs
        if (!this.wakeRequested && wait !== null) this.schedule(wait)
        return
      }
      if (!this.active) return
      const result = await requestReelDbMetadata(next.movie.imdb_id, apiKey, this.fetcher, this.lifetime.signal)
      if (this.active) await this.complete(next, result)
    }
  }

  private claim(): Promise<Claim | { waitMs: number | null }> {
    return withTransaction(this.pool, async db => {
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

      const waitMs = await reserveReelDbRequest(db, movie.round_priority)
      if (waitMs > 0) {
        if (movie.round_priority) return { waitMs }
        // A round may use reserved capacity before the background quota reopens.
        // Waking only rechecks eligibility. The shared gate still authorizes every lookup.
        const { rows: [round] } = await db.query<{ wait_ms: number | null }>(`
          SELECT ceil(extract(epoch FROM min(GREATEST(available_at, leased_until)) - clock_timestamp()) * 1000)::float8 AS wait_ms
          FROM film_app.movie_metadata_jobs WHERE round_priority AND attempts < $1`, [maxAttempts])
        return { waitMs: Math.max(0, Math.min(waitMs, round.wait_ms ?? waitMs)) }
      }

      const token = randomUUID()
      await db.query(`UPDATE film_app.movie_metadata_jobs
        SET lease_token = $2, leased_until = clock_timestamp() + interval '30 seconds' WHERE movie_id = $1`,
      [movie.movie_id, token])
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

    await withTransaction(this.pool, async db => {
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

      const cooldown = await applyReelDbCooldown(db, result)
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
