import type { BeforeApplicationShutdown } from '@nestjs/common'
import type { IncomingMessage, Server as HttpServer } from 'node:http'
import { Server, type Socket } from 'socket.io'
import type { ErrorMonitor } from './error-monitor.js'
import { RoomError, readSocketAuth } from './room-input.js'
import type { createRoomRateLimits } from './room-rate-limits.js'
import type { Rooms } from './rooms.js'

interface OutgoingEvents {
  'room:changed': (change: { revision: number }) => void
}

type RoomTransport = Socket['conn']
type RoomIdentity = ReturnType<typeof readSocketAuth>
type RoomSocketData = RoomIdentity & { authorizationDeadline: number }

const authorizationLimit = 12
const authorizationTimeout = 3_000
const rejectedTransportTimeout = 1_000

class SocketAuthorizationBusy extends Error {}

function memberChannel(code: string, hash: string) {
  return `room-member:${code}:${hash}`
}

export class RoomEvents implements BeforeApplicationShutdown {
  private io?: Server<Record<never, never>, OutgoingEvents, Record<never, never>, RoomSocketData>
  private readonly lastPublished = new Map<string, number>()

  attach(server: HttpServer, publicOrigin: string, rooms: Pick<Rooms, 'authenticate'>, limits: ReturnType<typeof createRoomRateLimits>,
    production: boolean, monitor: ErrorMonitor): void {
    this.io = new Server(server, {
      cors: { origin: publicOrigin },
      maxHttpBufferSize: 8_192,
      connectTimeout: 5_000,
    })
    this.io.engine.use((request: IncomingMessage, _response: unknown, next: (error?: Error) => void) => {
      const { origin, upgrade } = request.headers
      const sameOrigin = origin === publicOrigin || (origin === undefined && (!production || upgrade?.toLowerCase() !== 'websocket'))
      next(sameOrigin ? undefined : new Error('AUTH_REQUIRED'))
    })
    this.io.engine.use(limits.socket)
    this.io.engine.on('connection', limits.trackSocket)
    this.io.of('/').adapter.on('delete-room', (room) => this.lastPublished.delete(room))

    const attempts = new WeakMap<RoomTransport, 'started' | 'rejected'>()
    let authorizing = 0

    async function authorize({ code, hash }: RoomIdentity, deadline: number): Promise<void> {
      if (authorizing >= authorizationLimit) throw new SocketAuthorizationBusy()
      const remaining = deadline - performance.now()
      if (remaining <= 0) throw new Error('Socket authorization timed out.')

      authorizing++
      const check = Promise.resolve().then(() => rooms.authenticate(code, hash)).finally(() => {
        // The client deadline does not cancel the underlying database work.
        authorizing--
      })
      let timer: NodeJS.Timeout | undefined
      try {
        await Promise.race([check, new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Socket authorization timed out.')), remaining).unref()
        })])
        if (performance.now() >= deadline) throw new Error('Socket authorization timed out.')
      } finally {
        clearTimeout(timer)
      }
    }

    function closeAfterRejection(transport: RoomTransport): void {
      if (transport.readyState !== 'open' || attempts.get(transport) === 'rejected') return
      attempts.set(transport, 'rejected')
      const close = () => transport.close(true)
      // Socket.IO sends CONNECT_ERROR after the middleware's next(error) call.
      const timer = setTimeout(close, rejectedTransportTimeout).unref()
      transport.once('drain', close)
      transport.once('close', () => {
        clearTimeout(timer)
        transport.off('drain', close)
      })
    }

    this.io.use(async (socket, next) => {
      try {
        if (attempts.has(socket.conn)) throw new RoomError('AUTH_REQUIRED')
        attempts.set(socket.conn, 'started')
        const authorizationDeadline = performance.now() + authorizationTimeout
        const identity = readSocketAuth(socket.handshake.auth)
        await authorize(identity, authorizationDeadline)
        socket.data = { ...identity, authorizationDeadline }
      } catch (error) {
        const code = error instanceof RoomError ? 'AUTH_REQUIRED' : 'SERVICE_UNAVAILABLE'
        if (code === 'SERVICE_UNAVAILABLE' && !(error instanceof SocketAuthorizationBusy)) monitor.report('socket')
        closeAfterRejection(socket.conn)
        return next(Object.assign(new Error(code), { data: { code } }))
      }
      next()
    })
    this.io.on('connection', (socket) => {
      const { code, hash, authorizationDeadline } = socket.data
      socket.use((_packet, next) => next(new Error('INVALID_INPUT')))
      socket.on('error', () => socket.disconnect(true))
      void socket.join([`room:${code}`, memberChannel(code, hash)])
      void authorize(socket.data, authorizationDeadline).catch(error => {
        if (!(error instanceof RoomError || error instanceof SocketAuthorizationBusy)) monitor.report('socket')
        socket.disconnect(true)
      })
    })
  }

  disconnectRoom(code: string): void {
    const channel = `room:${code}`
    this.io?.in(channel).disconnectSockets(true)
    this.lastPublished.delete(channel)
  }

  disconnectMember(code: string, hash: string): void {
    this.io?.in(memberChannel(code, hash)).disconnectSockets(true)
  }

  publish(code: string, revision: number, memberHash?: string): void {
    const channel = memberHash === undefined ? `room:${code}` : memberChannel(code, memberHash)
    if (!this.io?.of('/').adapter.rooms.has(channel) || revision <= (this.lastPublished.get(channel) ?? -1)) return

    this.lastPublished.set(channel, revision)
    this.io.to(channel).emit('room:changed', { revision })
  }

  beforeApplicationShutdown(): void {
    this.io?.engine.close()
  }
}
