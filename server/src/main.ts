import { createHmac } from 'node:crypto'
import { Logger } from '@nestjs/common'
import { createApp } from './app.js'
import { makePool } from './database.js'
import { alertWebhook, ErrorMonitor } from './error-monitor.js'
import { readSynopsisConfig } from './movie-synopsis.js'

const logger = new Logger('RoomServer')

async function bootstrap(): Promise<void> {
  const { DATABASE_URL: databaseUrl, PUBLIC_ORIGIN: publicOrigin, PORT: portValue } = process.env
  if (!databaseUrl || !publicOrigin) throw new Error('DATABASE_URL and PUBLIC_ORIGIN are required.')

  const port = Number(portValue ?? 3001)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.')

  const production = process.env.NODE_ENV === 'production'
  const roomSessionSecret = process.env.ROOM_SESSION_SECRET?.trim() || (production ? undefined :
    createHmac('sha256', databaseUrl).update('film-room-session-development-v1').digest('hex'))
  const monitor = new ErrorMonitor({ notify: alertWebhook(process.env.ALERT_WEBHOOK_URL?.trim()) })
  const pool = makePool(databaseUrl)
  pool.on('error', () => monitor.report('database'))

  try {
    await pool.query(`SELECT 1 FROM film_app.rooms CROSS JOIN film_app.rounds CROSS JOIN film_app.round_movies
      CROSS JOIN film_app.round_votes CROSS JOIN film_app.movie_catalog
      CROSS JOIN film_app.solo_movie_rounds CROSS JOIN film_app.movie_metadata
      CROSS JOIN film_app.movie_metadata_jobs CROSS JOIN film_app.reeldb_request_gate
      CROSS JOIN film_app.reeldb_requests CROSS JOIN film_app.movie_catalog_evidence
      CROSS JOIN film_app.movie_synopsis_provider_gate CROSS JOIN film_app.participants
      WHERE movie_metadata_jobs.round_priority AND rooms.expires_at IS NOT NULL
        AND solo_movie_rounds.expires_at IS NOT NULL AND participants.left_at IS NULL AND participants.last_seen_at IS NULL
        AND rounds.superseded_at IS NULL AND movie_catalog.synopsis_attempts = 0
        AND movie_catalog.synopsis_recovery_status IS NULL LIMIT 0`).catch(() => {
      throw new Error('Could not verify the room database. Check the connection and run the migrations.')
    })
    const { rows: [database] } = await pool.query<{ server_encoding: string }>('SHOW server_encoding')
    if (database.server_encoding !== 'UTF8') {
      throw new Error('The room database must use UTF-8 encoding to store movie titles and descriptions.')
    }
    const synopsis = readSynopsisConfig(process.env)
    if (synopsis?.quota) await pool.query('SELECT requested_at FROM film_app.gemini_synopsis_requests LIMIT 0').catch(() => {
      throw new Error('Could not verify Gemini quota storage. Run the database migrations.')
    })
    if (!synopsis && (process.env.GEMINI_API_KEY?.trim() || process.env.GEMINI_SYNOPSIS_BACKFILL?.trim())) {
      logger.warn('Gemini synopsis generation is disabled. Confirm the Free tier and configure its request limits.')
    }
    const app = await createApp({ pool, publicOrigin, reeldbApiKey: process.env.REELDB_API_KEY?.trim(),
      prefillCatalog: true, synopsis, production, roomSessionSecret, monitor })
    app.enableShutdownHooks()
    try {
      await app.listen(port, '127.0.0.1')
    } catch (error) {
      await app.close()
      throw error
    }
    app.getHttpServer().once('close', () => { void pool.end().catch(() => monitor.report('database')) })
    logger.log(`Listening on http://127.0.0.1:${port}`)
  } catch (error) {
    await pool.end()
    throw error
  }
}

void bootstrap().catch((error: unknown) => {
  logger.error(error instanceof Error ? error.message : 'The room server could not start.')
  process.exitCode = 1
})
