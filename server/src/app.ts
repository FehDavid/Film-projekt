import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Catch, HttpException, Module } from '@nestjs/common'
import type { ArgumentsHost, ExceptionFilter, INestApplication, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { HttpAdapterHost, NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { Pool } from 'pg'
import { CatalogController } from './catalog.controller.js'
import { ErrorMonitor } from './error-monitor.js'
import { MovieMetadataController, MovieMetadataStore } from './movie-metadata.js'
import { MovieSynopsisWorker, type SynopsisConfig } from './movie-synopsis.js'
import { configureProductionHttp, configureRenderFrontend } from './production-http.js'
import { RoomEvents } from './room-events.js'
import { RoomError } from './room-input.js'
import { createRoomRateLimits, ROOM_RATE_LIMITS, RoomRateLimitError } from './room-rate-limits.js'
import { RoomSessions } from './room-sessions.js'
import { Rooms } from './rooms.js'
import { RoomsController } from './rooms.controller.js'

@Catch()
class RoomExceptionFilter implements ExceptionFilter {
  constructor(private readonly adapter: HttpAdapterHost, private readonly monitor: ErrorMonitor) {}

  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ServerResponse>()
    if (error instanceof RoomRateLimitError) {
      response.setHeader('Retry-After', error.retryAfter)
      response.setHeader('Cache-Control', 'no-store')
    }
    let failure: RoomError
    if (error instanceof RoomError) {
      failure = error
    } else if (error instanceof HttpException && error.getStatus() === 404) {
      failure = new RoomError('ROOM_NOT_FOUND')
    } else if (error instanceof HttpException && error.getStatus() < 500) {
      failure = new RoomError('INVALID_INPUT')
    } else if (typeof error === 'object' && error !== null && 'status' in error && error.status === 413) {
      failure = new RoomError('INVALID_INPUT')
    } else {
      failure = new RoomError('SERVICE_UNAVAILABLE')
    }
    if (failure.getStatus() >= 500) this.monitor.report('http', String(response.getHeader('X-Request-Id') ?? ''))
    this.adapter.httpAdapter.reply(response, failure.getResponse(), failure.getStatus())
  }
}

class RoomMaintenance implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout
  private running?: Promise<void>

  constructor(private readonly rooms: Rooms, private readonly monitor: ErrorMonitor) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      if (this.running) return
      this.running = this.rooms.maintain()
        .then(overdue => this.monitor.reportRetentionBacklog(overdue))
        .catch(() => this.monitor.report('lifecycle'))
        .finally(() => { this.running = undefined })
    }, 60_000).unref()
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer)
    await this.running
  }
}

export async function createApp({ pool, publicOrigin, reeldbApiKey, metadataFetch, prefillCatalog, synopsis,
  production = process.env.NODE_ENV === 'production', roomSessionSecret, monitor = new ErrorMonitor(), renderDist }: {
  pool: Pool
  publicOrigin: string
  reeldbApiKey?: string
  metadataFetch?: typeof fetch
  prefillCatalog?: boolean
  synopsis?: SynopsisConfig
  production?: boolean
  roomSessionSecret?: string
  monitor?: ErrorMonitor
  renderDist?: string
}): Promise<INestApplication> {
  const origin = new URL(publicOrigin)
  if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new Error('PUBLIC_ORIGIN must be an HTTP or HTTPS URL.')
  }
  const events = new RoomEvents()
  const sessions = new RoomSessions(roomSessionSecret, production)
  if (renderDist && !production) throw new Error('Render hosting requires production mode.')
  const limits = createRoomRateLimits({ proxy: renderDist ? 'render' : production ? 'loopback' : 'direct' })
  const metadata = new MovieMetadataStore(pool, reeldbApiKey, metadataFetch, prefillCatalog, Boolean(renderDist))
  const rooms = new Rooms(pool, origin.origin, (code, revision) => events.publish(code, revision), metadata, {
    disconnectRoom: code => events.disconnectRoom(code),
    disconnectMember: (code, hash) => events.disconnectMember(code, hash),
  })

  @Module({
    controllers: [RoomsController, CatalogController, MovieMetadataController],
    providers: [
      { provide: Rooms, useValue: rooms },
      { provide: RoomEvents, useValue: events },
      { provide: ROOM_RATE_LIMITS, useValue: limits },
      { provide: RoomSessions, useValue: sessions },
      { provide: RoomMaintenance, useValue: new RoomMaintenance(rooms, monitor) },
      { provide: MovieMetadataStore, useValue: metadata },
      { provide: MovieSynopsisWorker, useValue: new MovieSynopsisWorker(pool, synopsis) },
    ],
  })
  class RoomModule {}

  const app = await NestFactory.create<NestExpressApplication>(RoomModule, { abortOnError: false })
  app.use((_request: IncomingMessage, response: ServerResponse, next: () => void) => {
    response.setHeader('X-Request-Id', randomUUID())
    next()
  })
  configureProductionHttp(app, origin, production, Boolean(renderDist))
  app.use(limits.http)
  if (renderDist) configureRenderFrontend(app, renderDist, origin, () => pool.query('SELECT 1'))
  app.useGlobalFilters(new RoomExceptionFilter(app.get(HttpAdapterHost), monitor))
  await app.init()
  events.attach(app.getHttpServer(), origin.origin, rooms, limits, production, monitor)
  return app
}
