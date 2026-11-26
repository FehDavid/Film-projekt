import { Logger } from '@nestjs/common'
import { readFileSync } from 'node:fs'
import { Pool } from 'pg'
import { createApp } from './app.js'

const logger = new Logger('RoomServer')

function makePool(databaseUrl: string): Pool {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error('DATABASE_URL must be a PostgreSQL URL.')
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('DATABASE_URL must be a PostgreSQL URL.')
  }

  const caPath = process.env.DATABASE_SSL_CA || url.searchParams.get('sslrootcert')
  const sslMode = url.searchParams.get('sslmode')
  const host = url.searchParams.getAll('host').at(-1) || url.hostname
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(host.toLowerCase())
  const tlsRequested = ['true', '1'].includes(url.searchParams.get('ssl') ?? '')
    || (sslMode && sslMode !== 'disable') || url.searchParams.get('sslnegotiation') === 'direct'
  const ssl = !local || caPath || tlsRequested
    ? { rejectUnauthorized: true, ca: caPath ? readFileSync(caPath, 'utf8') : undefined }
    : false
  // node-postgres would otherwise allow URL parameters to replace the TLS configuration.
  for (const key of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) {
    url.searchParams.delete(key)
  }

  return new Pool({ connectionString: url.toString(), ssl, connectionTimeoutMillis: 5_000 })
}

async function bootstrap(): Promise<void> {
  const { DATABASE_URL: databaseUrl, PUBLIC_ORIGIN: publicOrigin, PORT: portValue } = process.env
  if (!databaseUrl || !publicOrigin) throw new Error('DATABASE_URL and PUBLIC_ORIGIN are required.')

  const port = Number(portValue ?? 3001)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.')

  const pool = makePool(databaseUrl)
  pool.on('error', () => logger.error('An idle database connection was lost.'))

  try {
    await pool.query('SELECT 1 FROM film_app.rooms LIMIT 0').catch(() => {
      throw new Error('Could not verify the room database. Check the connection and run the migrations.')
    })
    const app = await createApp({ pool, publicOrigin })
    app.enableShutdownHooks()
    await app.listen(port, '127.0.0.1')
    app.getHttpServer().once('close', () => { void pool.end() })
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
