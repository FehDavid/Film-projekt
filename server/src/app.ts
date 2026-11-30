import 'reflect-metadata'
import { Catch, HttpException, Logger, Module } from '@nestjs/common'
import type { ArgumentsHost, ExceptionFilter, INestApplication } from '@nestjs/common'
import { HttpAdapterHost, NestFactory } from '@nestjs/core'
import type { Pool } from 'pg'
import { CatalogController } from './catalog.controller.js'
import { MovieMetadataController, MovieMetadataStore } from './movie-metadata.js'
import { MovieSynopsisWorker, type SynopsisConfig } from './movie-synopsis.js'
import { RoomEvents } from './room-events.js'
import { RoomError } from './room-input.js'
import { Rooms } from './rooms.js'
import { RoomsController } from './rooms.controller.js'

@Catch()
class RoomExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(RoomExceptionFilter.name)

  constructor(private readonly adapter: HttpAdapterHost) {}

  catch(error: unknown, host: ArgumentsHost): void {
    let response: RoomError
    if (error instanceof RoomError) {
      response = error
    } else if (error instanceof HttpException && error.getStatus() === 404) {
      response = new RoomError('ROOM_NOT_FOUND')
    } else if (error instanceof HttpException && error.getStatus() < 500) {
      response = new RoomError('INVALID_INPUT')
    } else if (typeof error === 'object' && error !== null && 'status' in error && error.status === 413) {
      response = new RoomError('INVALID_INPUT')
    } else {
      this.logger.error('The room request failed.')
      response = new RoomError('SERVICE_UNAVAILABLE')
    }
    this.adapter.httpAdapter.reply(host.switchToHttp().getResponse(), response.getResponse(), response.getStatus())
  }
}

export async function createApp({ pool, publicOrigin, reeldbApiKey, metadataFetch, prefillCatalog, synopsis }: {
  pool: Pool
  publicOrigin: string
  reeldbApiKey?: string
  metadataFetch?: typeof fetch
  prefillCatalog?: boolean
  synopsis?: SynopsisConfig
}): Promise<INestApplication> {
  const origin = new URL(publicOrigin)
  if (origin.protocol !== 'http:' && origin.protocol !== 'https:') {
    throw new Error('PUBLIC_ORIGIN must be an HTTP or HTTPS URL.')
  }
  const events = new RoomEvents()
  const metadata = new MovieMetadataStore(pool, reeldbApiKey, metadataFetch, prefillCatalog)
  const rooms = new Rooms(pool, origin.origin, (code, revision) => events.publish(code, revision), metadata)

  @Module({
    controllers: [RoomsController, CatalogController, MovieMetadataController],
    providers: [
      { provide: Rooms, useValue: rooms },
      { provide: RoomEvents, useValue: events },
      { provide: MovieMetadataStore, useValue: metadata },
      { provide: MovieSynopsisWorker, useValue: new MovieSynopsisWorker(pool, synopsis) },
    ],
  })
  class RoomModule {}

  const app = await NestFactory.create(RoomModule, { abortOnError: false })
  app.useGlobalFilters(new RoomExceptionFilter(app.get(HttpAdapterHost)))
  await app.init()
  events.attach(app.getHttpServer(), origin.origin, rooms)
  return app
}
