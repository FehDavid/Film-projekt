import { once } from 'node:events'
import { preview } from 'vite'
import { createApp } from '../src/app.js'
import { createCatalogFixture } from './catalog-fixture.js'

// Both origins serve the same compiled frontend, each against its own local database.
async function serve(edition: 'before' | 'after', port: number) {
  const host = '127.0.0.1'
  const publicOrigin = `http://${host}:${port}`
  const fixture = await createCatalogFixture(edition)
  const app = await createApp({ pool: fixture.pool, publicOrigin, production: false })
    .catch(async error => { await fixture.close(); throw error })
  const close = async () => {
    try { await app.close() } finally { await fixture.close() }
  }
  try {
    await app.listen(0, host)
    const target = await app.getUrl()
    const web = await preview({
      configFile: false, envFile: false,
      preview: { host, port, strictPort: true, proxy: { '/api': { target }, '/socket.io': { target, ws: true } } },
    })
    console.log(edition, publicOrigin)
    return async () => {
      try { await web.close() } finally { await close() }
    }
  } catch (error) {
    await close()
    throw error
  }
}

const stopAfter = await serve('after', 4183)
try {
  const stopBefore = await serve('before', 4184)
  try {
    console.log('Enter to stop both previews')
    await Promise.race([once(process.stdin, 'data'), once(process, 'SIGINT'), once(process, 'SIGTERM')])
    process.stdin.pause()
  } finally { await stopBefore() }
} finally { await stopAfter() }
