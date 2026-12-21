import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import sharp from 'sharp'
import { isRecord } from '../../src/movie-data.js'
import { readReelDbPosterUrl } from './movie-metadata-sync.js'

export async function load<T>(path: string, fallback?: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (fallback !== undefined && (error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

export async function save(path: string, value: unknown) {
  const temp = path + '.' + process.pid + '.tmp'
  await writeFile(temp, JSON.stringify(value), { flush: true })
  await rename(temp, path)
}

type PosterState = 'ok' | 'broken' | 'retry'
type Posters = Record<string, PosterState>
// The original posters.json only records file signatures, not successful decoding.
const posterCache = 'posters-v2.json'
const maxPosterBytes = 8 * 1024 * 1024

export async function loadPosters(directory: string): Promise<Posters> {
  const states = await load<Posters>(join(directory, posterCache), {})
  if (!isRecord(states) || Object.values(states).some(s => s !== 'ok' && s !== 'retry' && s !== 'broken')) {
    throw new Error(`Invalid ${posterCache}. Check the file or repeat the audit with --refresh.`)
  }
  return states
}

export async function checkPoster(url: string, imdbId: string, fetcher = fetch): Promise<PosterState> {
  if (readReelDbPosterUrl(url, imdbId) !== url) return 'broken'
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(10000), redirect: 'error' })
    try {
      if ([404, 410].includes(response.status)) return 'broken'
      if (response.status !== 200 || !response.body || !response.headers.get('content-type')?.startsWith('image/')) return 'retry'
      if (Number(response.headers.get('content-length')) > maxPosterBytes) return 'broken'
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let length = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          length += value.byteLength
          if (length > maxPosterBytes) return 'broken'
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      try {
        const image = sharp(Buffer.concat(chunks, length), { failOn: 'warning', limitInputPixels: 8_000_000 })
        const { format, pages } = await image.metadata()
        if (!['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) > 1) return 'broken'
        await image.raw().toBuffer()
        return 'ok'
      } catch { return 'broken' }
    } finally { await response.body?.cancel() }
  } catch { return 'retry' }
}

export async function auditPosters(directory: string, movies: { imdbId: string; posterUrl: string | null }[], refresh = false) {
  const path = join(directory, posterCache)
  const states: Posters = refresh ? {} : await loadPosters(directory)
  const pending = movies.filter(({ posterUrl }) => posterUrl && states[posterUrl] !== 'ok')
  let unavailable = 0
  for (let offset = 0; offset < pending.length; offset += 4) {
    const started = performance.now()
    const batch = pending.slice(offset, offset + 4)
    await Promise.all(batch.map(async ({ posterUrl, imdbId }) => {
      states[posterUrl!] = await checkPoster(posterUrl!, imdbId)
    }))
    unavailable = batch.every(m => states[m.posterUrl!] === 'retry') ? unavailable + 1 : 0
    if (offset % 40 === 0 || offset + 4 >= pending.length || unavailable >= 2) await save(path, states)
    if (unavailable >= 2) throw new Error('Poster network unavailable. Retry the audit later.')
    if (offset % 200 === 0) console.log('Posters checked', offset + batch.length, '/', pending.length)
    const wait = 350 - (performance.now() - started)
    if (wait > 0 && offset + batch.length < pending.length) await sleep(wait)
  }
  return states
}
