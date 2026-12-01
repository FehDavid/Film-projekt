import type { INestApplication } from '@nestjs/common'
import type { IncomingMessage, ServerResponse } from 'node:http'
import helmet from 'helmet'

export function configureProductionHttp(
  app: INestApplication,
  origin: URL,
  production = process.env.NODE_ENV === 'production',
): void {
  if (!production) return
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin in production.')
  }

  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback')
  app.use(helmet({
    strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: false },
    xFrameOptions: { action: 'deny' },
  }))
  app.use((request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const requestOrigin = request.headers.origin
    if (requestOrigin === undefined || requestOrigin === origin.origin) {
      next()
      return
    }
    response.statusCode = 403
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.end(JSON.stringify({ code: 'AUTH_REQUIRED' }))
  })
}
