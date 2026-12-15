import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isSelectableCatalogMovie } from '../../shared/movie-catalog-policy.js'
import type { CatalogImportMovie } from './movie-catalog-import.js'
import type { ExpansionMovie } from './movie-expansion-apply.js'
import { checkPoster, load, save } from './movie-expansion-files.js'
import { isReelDbImdbId, requestReelDbMetadata } from './movie-metadata-sync.js'

type Result = { state: 'ready' | 'poster-retry'; movie: ExpansionMovie }
  | { state: 'unavailable' | 'runtime-conflict' | 'genre-conflict' | 'broken-poster'; detail: string }
export type Results = Map<string, Result>

export function workbookCount(available: number, complete: boolean) {
  if (complete) return available
  if (available >= 3004) return 3004
  if (available >= 2000) return 2000
  return available >= 1000 ? 1000 : 0
}

// Older results can come from much later in the candidate queue.
export function publishedFirst<T extends CatalogImportMovie>(ready: T[], published: CatalogImportMovie[]) {
  const pending = new Map(ready.map(movie => [movie.imdbId, movie]))
  if (pending.size !== ready.length) throw new Error('Duplicate ready movie.')
  const prefix = published.map(({ imdbId, title, year }) => {
    const movie = pending.get(imdbId)
    if (!movie || movie.title !== title || movie.year !== year) {
      throw new Error('Published movie missing, duplicated or changed: ' + imdbId)
    }
    pending.delete(imdbId)
    return movie
  })
  return [...prefix, ...pending.values()]
}

const usageLog = 'reeldb-usage.jsonl'
const keyFingerprint = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 16)

export async function lastQuota(directory: string, apiKey: string) {
  const keyId = keyFingerprint(apiKey)
  const log = await readFile(join(directory, usageLog), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  for (const line of log.split('\n').reverse()) {
    if (!line.trim()) continue
    const entry = JSON.parse(line)
    if (entry.keyId === keyId) {
      const { at, dailyLimit, remaining, status } = entry
      return { at, dailyLimit, remaining, status }
    }
  }
  return null
}

export async function readResults(directory: string) {
  const folder = join(directory, 'metadata')
  await mkdir(folder, { recursive: true })
  const files = (await readdir(folder)).filter(file => /^tt\d{7,62}\.json$/.test(file)).sort()
  const results: Results = new Map()
  for (let i = 0; i < files.length; i += 32) {
    await Promise.all(files.slice(i, i + 32).map(async file => {
      results.set(file.slice(0, -5), await load<Result>(join(folder, file)))
    }))
  }
  return results
}

export async function verifyMetadata(
  movie: CatalogImportMovie, response: Awaited<ReturnType<typeof requestReelDbMetadata>>, fetcher = fetch,
): Promise<Result> {
  if (response.kind !== 'title') return { state: 'unavailable', detail: response.kind }
  const { evidence, values: { posterUrl, imdbRating } } = response
  if (!posterUrl || imdbRating === null) return { state: 'unavailable', detail: !posterUrl ? 'poster' : 'rating' }
  const { duration, genres } = evidence
  if (duration !== null && (!isSelectableCatalogMovie(movie.year, movie.imdbId, duration)
    || movie.duration === null || Math.abs(movie.duration - duration) > 10)) {
    return { state: 'runtime-conflict', detail: String(duration) }
  }
  if (genres && !genres.some(genre => movie.genres.includes(genre)) && !genres.includes('animation')) {
    return { state: 'genre-conflict', detail: genres.join(',') }
  }
  return verifyImage({
    ...movie, synopsis: null, catalogActive: true, evidence, evidenceDuration: duration,
    genres: [...new Set([...movie.genres, ...genres ?? []])],
    posterUrl, imdbRating: Math.round(imdbRating * 10) / 10,
  }, fetcher)
}

async function verifyImage(movie: ExpansionMovie, fetcher: typeof fetch): Promise<Result> {
  const status = await checkPoster(movie.posterUrl!, movie.imdbId, fetcher)
  if (status === 'broken') return { state: 'broken-poster', detail: movie.posterUrl! }
  return { state: status === 'ok' ? 'ready' : 'poster-retry', movie }
}

export async function enrich(
  directory: string, apiKey: string, queue: CatalogImportMovie[], limit: number,
  results: Results, fetcher = fetch, target = Infinity,
) {
  const keyId = keyFingerprint(apiKey)
  let ready = queue.filter(m => results.get(m.imdbId)?.state === 'ready').length
  let remaining: number | null = null
  let nextRequest = 0
  let requests = 0
  let failures = 0
  let stop = 'queue exhausted'
  for (const movie of queue) {
    if (ready >= target) { stop = 'target reached'; break }
    if (remaining === 0) { stop = 'daily quota exhausted'; break }
    const { imdbId } = movie
    if (!isReelDbImdbId(imdbId) || !isSelectableCatalogMovie(movie.year, imdbId, movie.duration)) {
      throw new Error('Invalid expansion candidate.')
    }
    const stored = results.get(imdbId)
    let result: Result
    if (stored && !(stored.state === 'runtime-conflict' && Number(stored.detail) === movie.duration)) {
      if (stored.state !== 'poster-retry') continue
      result = await verifyImage(stored.movie, fetcher)
    } else {
      if (requests >= limit) { stop = 'batch limit'; break }
      if (nextRequest > Date.now()) await sleep(nextRequest - Date.now())
      nextRequest = Date.now() + 1550
      requests++
      let dailyLimit: number | null = null
      remaining = null
      const response = await requestReelDbMetadata(imdbId, apiKey, async (url, options) => {
        const reply = await fetcher(url, options)
        const count = (name: string) => {
          const value = reply.headers.get(name)
          return value && /^\d+$/.test(value) ? Number(value) : null
        }
        dailyLimit = count('x-ratelimit-limit')
        remaining = count('x-ratelimit-remaining')
        return reply
      })
      await appendFile(join(directory, usageLog), JSON.stringify({
        at: new Date().toISOString(), keyId, imdbId, dailyLimit, remaining,
        outcome: response.kind, status: response.kind === 'request-error' ? response.status : undefined,
      }) + '\n')
      if (response.kind === 'request-error' && response.status !== 404) {
        if (++failures >= 3 || (response.status && response.status < 500)) {
          stop = 'provider ' + (response.status ?? 'network error')
          break
        }
        await sleep(1500)
        continue
      }
      failures = 0
      result = await verifyMetadata(movie, response, fetcher)
    }
    await save(join(directory, 'metadata', imdbId + '.json'), result)
    results.set(imdbId, result)
    if (result.state === 'ready') ready++
    if (requests && requests % 50 === 0) console.log({ requests, remaining, ready })
  }
  return { requests, stop, remaining }
}
