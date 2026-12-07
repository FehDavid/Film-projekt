import { readFileSync } from 'node:fs'
import { Pool } from 'pg'

const startupErrorCategories = new Map([
  ['28P01', 'authentication'], ['28000', 'authentication'],
  ['SELF_SIGNED_CERT_IN_CHAIN', 'tls'], ['DEPTH_ZERO_SELF_SIGNED_CERT', 'tls'],
  ['UNABLE_TO_GET_ISSUER_CERT', 'tls'], ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'tls'],
  ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'tls'], ['CERT_HAS_EXPIRED', 'tls'], ['CERT_NOT_YET_VALID', 'tls'],
  ['ENOTFOUND', 'network'], ['EAI_AGAIN', 'network'], ['ECONNREFUSED', 'network'],
  ['ECONNRESET', 'network'], ['ENETUNREACH', 'network'], ['EHOSTUNREACH', 'network'],
  ['EPIPE', 'network'], ['57P03', 'network'],
  ['ETIMEDOUT', 'timeout'],
  ['3D000', 'schema'], ['3F000', 'schema'], ['42P01', 'schema'], ['42703', 'schema'],
  ['42501', 'permissions'],
])

function startupErrorCategory(error: unknown): string | undefined {
  if (!(error instanceof Error)) return

  const { code, message } = error as NodeJS.ErrnoException
  if (message === 'Connection terminated due to connection timeout'
    || message === 'timeout exceeded when trying to connect') return 'timeout'
  if (message === 'The server does not support SSL connections') return 'tls'
  if (message === 'Connection terminated unexpectedly') return 'network'

  if (code === 'XX000') {
    if (/\bECIRCUITBREAKER\b|too many authentication failures/i.test(message)) return 'pooler-block'
    if (/\bEAUTHQUERY\b|authentication error|tenant or user not found/i.test(message)) return 'authentication'
  }

  if (typeof code !== 'string') return
  if (code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_')) return 'tls'
  return startupErrorCategories.get(code)
}

export function databaseStartupError(phase: 'connect' | 'schema', error: unknown): Error {
  const category = startupErrorCategory(error)
    ?? startupErrorCategory(error instanceof Error ? error.cause : undefined)
    ?? 'unknown'
  return new Error(`Room database startup failed [phase=${phase} category=${category}].`)
}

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
