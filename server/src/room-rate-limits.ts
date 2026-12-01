import { ServerResponse, type IncomingMessage } from 'node:http'
import { isIP } from 'node:net'

const minute = 60_000
const maxWindows = 4096
const createLimit = 30
const joinSourceLimit = 90
const joinRoomLimit = 30
const socketHandshakeLimit = 90
const socketsPerSource = 32
const totalSocketLimit = 512
const errorBody = JSON.stringify({ code: 'RATE_LIMITED' })

type Middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => void
type EngineConnection = { request: IncomingMessage; once(event: 'close', callback: () => void): unknown }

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

function sourceAddress(request: IncomingMessage, trustLoopbackProxy: boolean): string {
  const peer = normalizeAddress(request.socket.remoteAddress ?? 'unknown')
  const value = request.headers['x-forwarded-for']
  const forwarded = typeof value === 'string' ? value.trim() : undefined
  return trustLoopbackProxy && (peer === '127.0.0.1' || peer === '::1') && forwarded && isIP(forwarded)
    ? normalizeAddress(forwarded)
    : peer
}

function rejectRequest(request: IncomingMessage, response: ServerResponse, wait: number): void {
  const retryAfter = String(Math.max(1, Math.ceil(wait / 1000)))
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

export function createRoomRateLimits({ trustLoopbackProxy = false, now = () => performance.now() }: {
  trustLoopbackProxy?: boolean
  now?: () => number
} = {}) {
  const requestWindows = new RequestWindows()
  const roomWindows = new RequestWindows()
  const socketWindows = new RequestWindows()
  const sourceConnections = new Map<string, number>()
  const pendingConnections = new WeakMap<IncomingMessage, (connection: EngineConnection) => void>()
  let totalConnections = 0

  const http: Middleware = (request, response, next) => {
    if (request.method !== 'POST') return next()
    const path = URL.parse(request.url ?? '/', 'http://localhost')?.pathname
    if (!path) return next()
    const create = /^\/api\/rooms\/?$/i.test(path)
    const join = /^\/api\/rooms\/([^/]+)\/join\/?$/i.exec(path)
    if (!create && !join) return next()

    const source = sourceAddress(request, trustLoopbackProxy)
    const time = now()
    const sourceWait = create
      ? requestWindows.take(`create:${source}`, createLimit, time)
      : requestWindows.take(`join:${source}`, joinSourceLimit, time)
    if (sourceWait) return rejectRequest(request, response, sourceWait)

    const room = join && roomIdentifier(join[1])
    const roomWait = room && roomWindows.take(room, joinRoomLimit, time)
    if (roomWait) return rejectRequest(request, response, roomWait)
    next()
  }

  const socket: Middleware = (request, response, next) => {
    const url = URL.parse(request.url ?? '/', 'http://localhost')
    if (request.method !== 'GET' || !url || url.searchParams.getAll('sid').at(-1)) return next()

    const source = sourceAddress(request, trustLoopbackProxy)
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

  return { http, socket, trackSocket }
}
