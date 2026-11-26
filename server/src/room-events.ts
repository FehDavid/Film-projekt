import type { BeforeApplicationShutdown } from '@nestjs/common'
import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { RoomError, roomCode, tokenHash } from './room-input.js'
import type { Rooms } from './rooms.js'

interface OutgoingEvents {
  'room:changed': (change: { revision: number }) => void
}

export class RoomEvents implements BeforeApplicationShutdown {
  private io?: Server<Record<never, never>, OutgoingEvents, Record<never, never>, { code: string }>
  private readonly lastPublished = new Map<string, number>()

  attach(server: HttpServer, publicOrigin: string, rooms: Rooms): void {
    this.io = new Server(server, {
      cors: { origin: publicOrigin },
      allowRequest: (request, allow) => {
        const { origin } = request.headers
        allow(null, origin === undefined || origin === publicOrigin)
      },
    })
    this.io.of('/').adapter.on('delete-room', (room) => this.lastPublished.delete(room))
    this.io.use(async (socket, next) => {
      try {
        const code = roomCode(socket.handshake.auth?.code)
        await rooms.authenticate(code, tokenHash(socket.handshake.auth?.token))
        socket.data.code = code
      } catch (error) {
        const code = error instanceof RoomError ? 'AUTH_REQUIRED' : 'SERVICE_UNAVAILABLE'
        return next(Object.assign(new Error(code), { data: { code } }))
      }
      next()
    })
    this.io.on('connection', (socket) => {
      void socket.join(`room:${socket.data.code}`)
    })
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
