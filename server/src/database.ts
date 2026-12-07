import { readFileSync } from 'node:fs'
import { Pool } from 'pg'

const startupErrorCategories = new Map([
  ['28P01', 'authentication'], ['28000', 'authentication'],
  ['ENOTFOUND', 'network'], ['EAI_AGAIN', 'network'], ['ECONNREFUSED', 'network'],
  ['ECONNRESET', 'network'], ['ENETUNREACH', 'network'], ['EHOSTUNREACH', 'network'],
  ['EPIPE', 'network'], ['57P03', 'network'],
  ['ETIMEDOUT', 'timeout'],
  ['3D000', 'schema'], ['3F000', 'schema'], ['42P01', 'schema'], ['42703', 'schema'],
  ['42501', 'permissions'],
])

const startupTlsReasons = new Map([
  ['SELF_SIGNED_CERT_IN_CHAIN', 'untrusted-ca'], ['DEPTH_ZERO_SELF_SIGNED_CERT', 'untrusted-ca'],
  ['UNABLE_TO_GET_ISSUER_CERT', 'untrusted-ca'], ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'untrusted-ca'],
  ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'untrusted-ca'], ['CERT_HAS_EXPIRED', 'certificate-validity'],
  ['CERT_NOT_YET_VALID', 'certificate-validity'], ['ERR_TLS_CERT_ALTNAME_INVALID', 'hostname'],
])

function startupFailure(error: unknown): { category: string, reason?: string } | undefined {
  if (!(error instanceof Error)) return

  const { code, message } = error as NodeJS.ErrnoException
  if (message === 'Connection terminated due to connection timeout'
    || message === 'timeout exceeded when trying to connect') return { category: 'timeout' }
  if (message === 'The server does not support SSL connections') return { category: 'tls', reason: 'unsupported' }
  if (message === 'Connection terminated unexpectedly') return { category: 'network' }

  if (code === 'XX000') {
    if (/\bECIRCUITBREAKER\b|too many authentication failures/i.test(message)) return { category: 'pooler-block' }
    if (/\bEAUTHQUERY\b|authentication error|tenant or user not found/i.test(message)) return { category: 'authentication' }
  }

  if (typeof code !== 'string') return
  const reason = startupTlsReasons.get(code)
  if (reason) return { category: 'tls', reason }
  if (code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_')) return { category: 'tls', reason: 'protocol' }
  const category = startupErrorCategories.get(code)
  if (category) return { category }
}

export function databaseStartupError(phase: 'connect' | 'schema', error: unknown, caConfigured?: boolean): Error {
  const { category, reason } = startupFailure(error)
    ?? startupFailure(error instanceof Error ? error.cause : undefined)
    ?? { category: 'unknown' }
  const detail = reason ? ` reason=${reason}` : ''
  const trust = category === 'tls' && caConfigured !== undefined ? ` ca=${caConfigured ? 'configured' : 'default'}` : ''
  return new Error(`Room database startup failed [phase=${phase} category=${category}${detail}${trust}].`)
}

export function makePool(databaseUrl: string, variable = 'DATABASE_URL', { useBundledSupabaseCa = false } = {}): Pool {
  let url: URL
  try {
    url = new URL(databaseUrl)
  } catch {
    throw new Error(`${variable} must be a PostgreSQL URL.`)
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${variable} must be a PostgreSQL URL.`)
  }

  const sslMode = url.searchParams.get('sslmode')
  const host = url.searchParams.getAll('host').at(-1) || url.hostname
  const hostname = host.toLowerCase()
  const defaultCaPath = useBundledSupabaseCa && hostname.endsWith('.pooler.supabase.com') ? 'server/prod-ca-2021.crt' : undefined
  const caPath = process.env.DATABASE_SSL_CA?.trim() || url.searchParams.get('sslrootcert') || defaultCaPath
  const sslnegotiation = url.searchParams.getAll('sslnegotiation').at(-1) || undefined
  if (sslnegotiation !== undefined && sslnegotiation !== 'postgres' && sslnegotiation !== 'direct') {
    throw new Error(`${variable} has an invalid PostgreSQL TLS negotiation mode.`)
  }
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname)
  const tlsRequested = ['true', '1'].includes(url.searchParams.get('ssl') ?? '')
    || (sslMode && sslMode !== 'disable') || sslnegotiation === 'direct'
  const ssl = !local || caPath || tlsRequested
    ? { rejectUnauthorized: true, ca: caPath ? readFileSync(caPath, 'utf8') : undefined }
    : false
  // node-postgres would otherwise allow URL parameters to replace the TLS configuration.
  for (const key of ['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'sslnegotiation', 'uselibpqcompat']) {
    url.searchParams.delete(key)
  }

  return new Pool({ connectionString: url.toString(), ssl, sslnegotiation, connectionTimeoutMillis: 5_000 })
}
