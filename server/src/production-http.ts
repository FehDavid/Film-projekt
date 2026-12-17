import type { INestApplication } from '@nestjs/common'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { NestExpressApplication } from '@nestjs/platform-express'
import helmet from 'helmet'

export function configureProductionHttp(
  app: INestApplication,
  origin: URL,
  production = process.env.NODE_ENV === 'production',
  onRender = false,
): void {
  if (!production) return
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) {
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin in production.')
  }

  if (!onRender) app.getHttpAdapter().getInstance().set('trust proxy', 'loopback')
  app.use(helmet({
    contentSecurityPolicy: { directives: {
      imgSrc: ["'self'", 'data:', 'https://image.reeldb.io', 'https://image.tmdb.org'],
      connectSrc: ["'self'", `wss://${origin.host}`],
    } },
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

export function configureRenderFrontend(app: NestExpressApplication, dist: string, origin: URL, checkDatabase: () => Promise<unknown>): void {
  // Use the configured HTTPS origin even if the frontend was built before the domain was assigned.
  const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(
    /(<meta (?:property="og:image(?::secure_url)?"|name="twitter:image") content=")https?:\/\/[^/"]+/g,
    (_, prefix) => prefix + origin.origin,
  )
  const page = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL('/', origin)
    const room = new URLSearchParams(request.url?.split('?')[1]).get('room')
    if (room && /^[a-z0-9_-]{1,64}$/i.test(room)) url.searchParams.set('room', room)
    response.setHeader('Cache-Control', 'no-cache')
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(html.replace('</head>', () => `<meta property="og:url" content="${url.href}" /></head>`))
  }
  app.getHttpAdapter().get('/', page)
  app.getHttpAdapter().get('/index.html', page)

  let pending: Promise<boolean> | undefined
  let checkedUntil = -Infinity
  let databaseReady = false

  async function isDatabaseReady(): Promise<boolean> {
    if (performance.now() < checkedUntil) return databaseReady
    if (!pending) {
      const result = Promise.resolve().then(checkDatabase).then(() => true, () => false)
      let timeout: NodeJS.Timeout | undefined
      const deadline = new Promise<boolean>(resolve => { timeout = setTimeout(resolve, 1500, false).unref() })
      pending = Promise.race([result, deadline]).then(ready => {
        clearTimeout(timeout)
        databaseReady = ready
        checkedUntil = performance.now() + 5000
        return ready
      })
      void Promise.all([pending, result]).then(() => { pending = undefined })
    }
    return pending
  }

  app.getHttpAdapter().get('/healthz', (_request: IncomingMessage, response: ServerResponse) => {
    response.setHeader('Content-Type', 'application/json')
    response.setHeader('Cache-Control', 'no-store')
    response.end(JSON.stringify({ status: 'ok' }))
  })
  app.getHttpAdapter().get('/readyz', async (_request: IncomingMessage, response: ServerResponse) => {
    const ready = await isDatabaseReady()
    response.statusCode = ready ? 200 : 503
    response.setHeader('Content-Type', 'application/json')
    response.setHeader('Cache-Control', 'no-store')
    response.end(JSON.stringify({ status: ready ? 'ok' : 'unavailable' }))
  })
  app.useStaticAssets(dist, {
    redirect: false,
    setHeaders(response, path) {
      const asset = relative(dist, path)
      const hashed = asset.startsWith(`assets${sep}`) && /-[a-z0-9_-]{8}\.[a-z0-9]+$/i.test(asset)
      response.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
    },
  })
}
