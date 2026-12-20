import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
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

export async function loadPosters(directory: string): Promise<Posters> {
  const states = await load<Posters>(join(directory, 'posters.json'), {})
  if (!isRecord(states) || Object.values(states).some(s => s !== 'ok' && s !== 'retry' && s !== 'broken')) {
    throw new Error('Invalid posters.json. Check the file or repeat the audit with --refresh.')
  }
  return states
}

export async function checkPoster(url: string, imdbId: string, fetcher = fetch): Promise<PosterState> {
  if (readReelDbPosterUrl(url, imdbId) !== url) return 'broken'
  try {
    const response = await fetcher(url, {
      headers: { Range: 'bytes=0-31' }, signal: AbortSignal.timeout(10000), redirect: 'error',
    })
    try {
      if ([404, 410].includes(response.status)) return 'broken'
      if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('image/')) return 'retry'
      const reader = response.body.getReader()
      try {
        const bytes = Buffer.alloc(12)
        let length = 0
        while (length < bytes.length) {
          const { done, value } = await reader.read()
          if (done) break
          length += Buffer.from(value).copy(bytes, length)
        }
        return bytes.toString('hex', 0, 3) === 'ffd8ff' || bytes.toString('hex', 0, 8) === '89504e470d0a1a0a'
          || (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') ? 'ok' : 'retry'
      } finally { reader.releaseLock() }
    } finally { await response.body?.cancel() }
  } catch { return 'retry' }
}

export async function auditPosters(directory: string, movies: { imdbId: string; posterUrl: string | null }[], refresh = false) {
  const path = join(directory, 'posters.json')
  const states: Posters = refresh ? {} : await loadPosters(directory)
  const pending = movies.filter(({ posterUrl }) => posterUrl && states[posterUrl] !== 'ok')
  let unavailable = 0
  for (let offset = 0; offset < pending.length; offset += 4) {
    const batch = pending.slice(offset, offset + 4)
    await Promise.all(batch.map(async ({ posterUrl, imdbId }) => {
      states[posterUrl!] = await checkPoster(posterUrl!, imdbId)
    }))
    unavailable = batch.every(m => states[m.posterUrl!] === 'retry') ? unavailable + 1 : 0
    if (offset % 40 === 0 || offset + 4 >= pending.length || unavailable >= 2) await save(path, states)
    if (unavailable >= 2) throw new Error('Poster network unavailable. Retry the audit later.')
    if (offset % 200 === 0) console.log('Posters checked', offset + batch.length, '/', pending.length)
    await sleep(350)
  }
  return states
}
