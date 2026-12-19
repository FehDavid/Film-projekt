import { ServerResponse, type IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { RoomError } from './room-input.js'

const minute = 60_000
const maxWindows = 4096
const createLimit = 30
const globalIntakeLimit = 60
const soloSourceLimit = 12
const soloConcurrency = 4
const joinSourceLimit = 90
const joinByCodeSourceLimit = 20
const joinSourceRoomLimit = 24
const joinRoomLimit = 30
const readSourceLimit = 600
const roomMutationSourceLimit = 300
const socketHandshakeLimit = 90
const socketsPerSource = 32
const totalSocketLimit = 512
const errorBody = JSON.stringify({ code: 'RATE_LIMITED' })

type Middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => void
type EngineConnection = { request: IncomingMessage; once(event: 'close', callback: () => void): unknown }
type ProxyMode = 'direct' | 'loopback' | 'render'

export const ROOM_RATE_LIMITS = Symbol('ROOM_RATE_LIMITS')
export type RoomRateLimits = ReturnType<typeof createRoomRateLimits>

function retryAfterSeconds(wait: number): number {
  return Math.max(1, Math.ceil(wait / 1000))
}

export class RoomRateLimitError extends RoomError {
  readonly retryAfter: number

  constructor(wait: number) {
    super('RATE_LIMITED')
    this.retryAfter = retryAfterSeconds(wait)
  }
}

class RequestWindows {
  private readonly windows = new Map<string, { count: number; reset: number }>()

  take(key: string, limit: number, now: number): number {
    for (const [identifier, window] of this.windows) {
      if (window.reset > now) break
      this.windows.delete(identifier)
    }

    const window = this.windows.get(key)
    if (window) {
      if (window.count === limit) return window.reset - now
      window.count++
      return 0
    }

    if (this.windows.size >= maxWindows) return minute
    this.windows.set(key, { count: 1, reset: now + minute })
    return 0
  }
}

function normalizeAddress(input: string): string {
  const address = input.split('%', 1)[0]
  if (isIP(address) !== 6) return address

  const canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1)
  const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical)
  if (!mapped) return canonical

  const high = parseInt(mapped[1], 16)
  const low = parseInt(mapped[2], 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

function sourceAddress(request: IncomingMessage, proxy: ProxyMode): string {
  const peer = normalizeAddress(request.socket.remoteAddress ?? 'unknown')
  if (proxy === 'direct' || (proxy === 'loopback' && peer !== '127.0.0.1' && peer !== '::1')) return peer
  const value = request.headers[proxy === 'render' ? 'cf-connecting-ip' : 'x-forwarded-for']
  const forwarded = typeof value === 'string' ? value.trim() : undefined
  return forwarded && isIP(forwarded) ? normalizeAddress(forwarded) : peer
}

function rejectRequest(request: IncomingMessage, response: ServerResponse, wait: number): void {
  const retryAfter = String(retryAfterSeconds(wait))
  if (response instanceof ServerResponse) {
    response.writeHead(429, { 'content-type': 'application/json', 'retry-after': retryAfter, 'cache-control': 'no-store' })
    response.end(errorBody)
    return
  }

  // Engine.IO passes a synthetic response whose end() would close the upgrade without HTTP headers.
  request.socket.end([
    'HTTP/1.1 429 Too Many Requests', 'Connection: close', 'Cache-Control: no-store',
    'Content-Type: application/json', `Retry-After: ${retryAfter}`, `Content-Length: ${Buffer.byteLength(errorBody)}`,
    '', errorBody,
  ].join('\r\n'))
}

function roomIdentifier(segment: string): string | undefined {
  try {
    const decoded = decodeURIComponent(segment)
    return /^[a-z0-9_-]{1,64}$/i.test(decoded) ? decoded : undefined
  } catch {
    return undefined
  }
}

function httpBudget(method: string | undefined, path: string): { key: string; limit: number; invite?: string } | undefined {
  if (method === 'GET' || method === 'HEAD') {
    if (/^\/api\/rooms\/[^/]+\/?$/i.test(path)) return { key: 'snapshot', limit: readSourceLimit }
    if (/^\/api\/movies\/metadata\/?$/i.test(path)) return { key: 'metadata', limit: readSourceLimit }
    return
  }

  if (method === 'POST') {
    if (/^\/api\/rooms\/?$/i.test(path)) return { key: 'create', limit: createLimit }
    if (/^\/api\/movies\/solo-rounds\/?$/i.test(path)) return { key: 'solo', limit: soloSourceLimit }
    if (/^\/api\/rooms\/join-by-code\/?$/i.test(path)) return { key: 'join-by-code', limit: joinByCodeSourceLimit }
    const join = /^\/api\/rooms\/([^/]+)\/join\/?$/i.exec(path)
    if (join) return { key: 'join', limit: joinSourceLimit, invite: roomIdentifier(join[1]) }
  }

  if ((method === 'DELETE' || method === 'PATCH' || method === 'POST' || method === 'PUT')
      && /^\/api\/rooms\/[^/]+(?:\/.*)?$/i.test(path)) {
    return { key: 'room-mutation', limit: roomMutationSourceLimit }
  }
}

export function createRoomRateLimits({ proxy = 'direct', now = () => performance.now() }: {
  proxy?: ProxyMode
  now?: () => number
} = {}) {
  const requestWindows = new RequestWindows()
  const joinSourceRoomWindows = new RequestWindows()
  const roomWindows = new RequestWindows()
  const globalIntakeWindows = new RequestWindows()
  const socketWindows = new RequestWindows()
  const sourceConnections = new Map<string, number>()
  const pendingConnections = new WeakMap<IncomingMessage, (connection: EngineConnection) => void>()
  let totalConnections = 0
  let activeSoloRounds = 0

  const http: Middleware = (request, response, next) => {
    const path = URL.parse(request.url ?? '/', 'http://localhost')?.pathname
    const budget = path && httpBudget(request.method, path)
    if (!budget) return next()

    const source = sourceAddress(request, proxy)
    const time = now()
    const sourceWait = requestWindows.take(`${budget.key}:${source}`, budget.limit, time)
    if (sourceWait) return rejectRequest(request, response, sourceWait)

    const roomWait = budget.invite && joinSourceRoomWindows.take(`${source}:${budget.invite}`, joinSourceRoomLimit, time)
    if (roomWait) return rejectRequest(request, response, roomWait)
    next()
  }

  const admitRoomCreation = () => {
    const wait = globalIntakeWindows.take('create', globalIntakeLimit, now())
    if (wait) throw new RoomRateLimitError(wait)
  }

  const admitRoomJoin = (room: string) => {
    const wait = roomWindows.take(room, joinRoomLimit, now())
    if (wait) throw new RoomRateLimitError(wait)
  }

  const runSolo = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (activeSoloRounds >= soloConcurrency) throw new RoomRateLimitError(1000)
    const wait = globalIntakeWindows.take('solo', globalIntakeLimit, now())
    if (wait) throw new RoomRateLimitError(wait)

    activeSoloRounds++
    try {
      return await operation()
    } finally {
      activeSoloRounds--
    }
  }

  const socket: Middleware = (request, response, next) => {
    const url = URL.parse(request.url ?? '/', 'http://localhost')
    if (request.method !== 'GET' || !url || url.searchParams.getAll('sid').at(-1)) return next()

    const source = sourceAddress(request, proxy)
    const wait = socketWindows.take(source, socketHandshakeLimit, now())
    if (wait) return rejectRequest(request, response, wait)

    const count = sourceConnections.get(source) ?? 0
    if (count >= socketsPerSource || totalConnections >= totalSocketLimit) return rejectRequest(request, response, 1000)
    sourceConnections.set(source, count + 1)
    totalConnections++

    const release = () => {
      const remaining = (sourceConnections.get(source) ?? 1) - 1
      if (remaining) sourceConnections.set(source, remaining)
      else sourceConnections.delete(source)
      totalConnections--
    }
    const detach = () => {
      clearTimeout(deadline)
      request.socket.off('close', cancel)
      if (response instanceof ServerResponse) {
        response.off('finish', finish)
        response.off('close', close)
      }
    }
    const cancel = () => {
      if (!pendingConnections.delete(request)) return
      detach()
      release()
    }
    const finish = () => { if (response.statusCode >= 400) cancel() }
    const close = () => { if (!response.writableFinished) cancel() }
    const deadline = setTimeout(cancel, 10_000).unref()
    pendingConnections.set(request, connection => {
      pendingConnections.delete(request)
      detach()
      connection.once('close', release)
    })
    request.socket.once('close', cancel)
    if (response instanceof ServerResponse) {
      response.once('finish', finish)
      response.once('close', close)
    }
    next()
  }

  const trackSocket = (connection: EngineConnection) => {
    pendingConnections.get(connection.request)?.(connection)
  }

  return { http, socket, trackSocket, admitRoomCreation, admitRoomJoin, runSolo }
}
