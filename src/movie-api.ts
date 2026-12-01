import { useEffect, useState } from 'react'
import type { MovieMetadataById } from '../shared/movie-metadata'
import { genres, roundSize, type Movie, type MovieSelection, type Preference } from './catalog'

const metadataPollDelay = 1500
const initialMetadataPollDelay = 400
const initialMetadataPollWindow = 2000
const maxMetadataPollDelay = 45_000

export function isMovieId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isMovie(value: unknown): value is Movie {
  if (!isRecord(value)) return false
  const { id, title, year, duration, genres: movieGenres, familiarity, synopsis } = value
  return isMovieId(id)
    && typeof title === 'string' && title.trim().length > 0
    && typeof year === 'number' && Number.isSafeInteger(year) && year > 0
    && (duration === null || (typeof duration === 'number' && Number.isSafeInteger(duration) && duration > 0))
    && Array.isArray(movieGenres) && movieGenres.length > 0
    && movieGenres.every(genre => typeof genre === 'string' && Object.hasOwn(genres, genre))
    && (familiarity === 'known' || familiarity === 'hidden')
    && typeof synopsis === 'string'
}

function newRequestId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

export async function requestSoloRound(
  preference: Preference, signal: AbortSignal, excludeMovieIds: readonly string[] = [],
): Promise<MovieSelection | undefined> {
  const body = JSON.stringify({ requestId: newRequestId(), preference, excludeMovieIds })

  for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
    try {
      const response = await fetch('/api/movies/solo-rounds', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
      })
      if (response.status === 502 || response.status === 504) continue
      if (!response.ok) return

      const data: unknown = await response.json()
      if (!isRecord(data) || typeof data.expanded !== 'boolean' || !Array.isArray(data.movies)
        || data.movies.length !== roundSize || !data.movies.every(isMovie)
        || new Set(data.movies.map(movie => movie.id)).size !== roundSize) return
      return { movies: data.movies, expanded: data.expanded,
        metadata: isRecord(data.metadata) ? readMetadata(data.metadata, data.movies.map(movie => movie.id)) : undefined }
    } catch {
      // Retry with the same round request ID after an interrupted connection.
    }
  }
}

async function fetchMetadata(ids: string[], signal: AbortSignal): Promise<MovieMetadataById> {
  const query = new URLSearchParams({ ids: ids.join(',') })
  const response = await fetch(`/api/movies/metadata?${query}`, {
    cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  })
  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    throw new Error('Movie metadata is temporarily unavailable')
  }
  if (!response.ok) return {}

  const data: unknown = await response.json()
  return isRecord(data) ? readMetadata(data, ids) : {}
}

function readMetadata(data: Record<string, unknown>, ids: string[]): MovieMetadataById {
  const metadata: MovieMetadataById = {}
  for (const id of ids) {
    const entry = data[id]
    if (!isRecord(entry)) continue
    metadata[id] = {
      posterUrl: typeof entry.posterUrl === 'string' ? entry.posterUrl : null,
      imdbRating: typeof entry.imdbRating === 'number' && Number.isFinite(entry.imdbRating) ? entry.imdbRating : null,
      pending: entry.pending === true,
    }
  }
  return metadata
}

export function useRoundMetadata(
  movies: readonly Movie[] | undefined, roundKey: number | string | null, initial?: MovieMetadataById,
) {
  const idsKey = movies ? [...new Set(movies.map(movie => movie.id).filter(isMovieId))].slice(0, roundSize).join(',') : ''
  const pendingKey = initial ? idsKey.split(',').filter(id => !initial[id] || initial[id].pending).join(',') : idsKey
  const [metadata, setMetadata] = useState<{ idsKey: string; roundKey: number | string; data: MovieMetadataById }>()

  useEffect(() => {
    if (!idsKey || !pendingKey || roundKey === null) return

    const activeRound = roundKey
    const request = new AbortController()
    const { signal } = request
    let timer: ReturnType<typeof setTimeout> | undefined
    let pendingIds = pendingKey.split(',')
    let delay = metadataPollDelay
    let loading = false
    const fastUntil = performance.now() + initialMetadataPollWindow

    async function load() {
      clearTimeout(timer)
      if (signal.aborted || document.hidden || !pendingIds.length || loading) return
      loading = true

      const incoming = await fetchMetadata(pendingIds, signal).catch(() => undefined)
      loading = false
      if (signal.aborted) return
      if (incoming) {
        const changes = Object.fromEntries(pendingIds.map(id => [id, incoming[id] ?? { posterUrl: null, imdbRating: null }]))
        setMetadata(previous => ({ idsKey, roundKey: activeRound, data: {
          ...(previous?.idsKey === idsKey && previous.roundKey === activeRound ? previous.data : {}), ...changes,
        } }))

        const stillPending = pendingIds.filter(id => incoming[id]?.pending)
        if (stillPending.length < pendingIds.length) delay = metadataPollDelay
        pendingIds = stillPending
      }

      if (!pendingIds.length || document.hidden) return
      const fast = incoming && performance.now() + initialMetadataPollDelay <= fastUntil
      timer = setTimeout(load, fast ? initialMetadataPollDelay : delay)
      if (!fast) delay = Math.min(delay * 2, maxMetadataPollDelay)
    }

    function onVisibilityChange() {
      if (document.hidden) clearTimeout(timer)
      else void load()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    void load()
    return () => {
      request.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [idsKey, roundKey, pendingKey])

  if (!metadata || metadata.roundKey !== roundKey || metadata.idsKey !== idsKey) return initial ?? {}
  const data = { ...initial }
  for (const [id, entry] of Object.entries(metadata.data)) {
    const seed = initial?.[id]
    if (seed && !seed.pending) continue
    data[id] = { ...entry, posterUrl: entry.posterUrl ?? seed?.posterUrl ?? null,
      imdbRating: entry.imdbRating ?? seed?.imdbRating ?? null }
  }
  return data
}
