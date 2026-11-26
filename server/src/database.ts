import { readFileSync } from 'node:fs'
import { Pool } from 'pg'

export function makePool(databaseUrl: string, variable = 'DATABASE_URL'): Pool {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error(`${variable} must be a PostgreSQL URL.`)
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${variable} must be a PostgreSQL URL.`)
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
