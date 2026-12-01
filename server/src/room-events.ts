import type { BeforeApplicationShutdown } from '@nestjs/common'
import type { IncomingMessage, Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import type { ErrorMonitor } from './error-monitor.js'
import { RoomError, readSocketAuth } from './room-input.js'
import type { createRoomRateLimits } from './room-rate-limits.js'
import type { Rooms } from './rooms.js'

interface OutgoingEvents {
  'room:changed': (change: { revision: number }) => void
}

export class RoomEvents implements BeforeApplicationShutdown {
  private io?: Server<Record<never, never>, OutgoingEvents, Record<never, never>, { code: string; hash: string }>
  private readonly lastPublished = new Map<string, number>()

  attach(server: HttpServer, publicOrigin: string, rooms: Pick<Rooms, 'authenticate'>, limits: ReturnType<typeof createRoomRateLimits>,
    production: boolean, monitor: ErrorMonitor): void {
    this.io = new Server(server, {
      cors: { origin: publicOrigin },
      maxHttpBufferSize: 8_192,
    })
    this.io.engine.use((request: IncomingMessage, _response: unknown, next: (error?: Error) => void) => {
      const { origin, upgrade } = request.headers
      const sameOrigin = origin === publicOrigin || (origin === undefined && (!production || upgrade?.toLowerCase() !== 'websocket'))
      next(sameOrigin ? undefined : new Error('AUTH_REQUIRED'))
    })
    this.io.engine.use(limits.socket)
    this.io.engine.on('connection', limits.trackSocket)
    this.io.of('/').adapter.on('delete-room', (room) => this.lastPublished.delete(room))
    this.io.use(async (socket, next) => {
      try {
        const identity = readSocketAuth(socket.handshake.auth)
        await rooms.authenticate(identity.code, identity.hash)
        socket.data = identity
      } catch (error) {
        const code = error instanceof RoomError ? 'AUTH_REQUIRED' : 'SERVICE_UNAVAILABLE'
        if (code === 'SERVICE_UNAVAILABLE') monitor.report('socket')
        return next(Object.assign(new Error(code), { data: { code } }))
      }
      next()
    })
    this.io.on('connection', (socket) => {
      const { code, hash } = socket.data
      socket.use((_packet, next) => next(new Error('INVALID_INPUT')))
      socket.on('error', () => socket.disconnect(true))
      void socket.join([`room:${code}`, `room-member:${code}:${hash}`])
      void rooms.authenticate(code, hash).catch(error => {
        if (!(error instanceof RoomError)) monitor.report('socket')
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
    this.io?.in(`room-member:${code}:${hash}`).disconnectSockets(true)
  }

  publish(code: string, revision: number): void {
    const room = `room:${code}`
    if (!this.io?.of('/').adapter.rooms.has(room) || revision <= (this.lastPublished.get(room) ?? -1)) return

    this.lastPublished.set(room, revision)
    this.io.to(room).emit('room:changed', { revision })
  }

  beforeApplicationShutdown(): void {
    this.io?.engine.close()
  }
}
