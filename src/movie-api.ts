import { useEffect, useState } from 'react'
import type { MovieMetadataById } from '../shared/movie-metadata'
import { genres, roundSize, type Movie, type MovieSelection, type Preference } from './catalog'

const metadataPollDelay = 1500
const maxMetadataFailures = 3

function isMovieId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isMovie(value: unknown): value is Movie {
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

export async function requestSoloRound(preference: Preference, signal: AbortSignal): Promise<MovieSelection | undefined> {
  const body = JSON.stringify({ requestId: newRequestId(), preference })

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
      return { movies: data.movies, expanded: data.expanded }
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
  if (response.status >= 500) throw new Error('Movie metadata is temporarily unavailable')
  if (!response.ok) return {}

  const data: unknown = await response.json()
  if (!isRecord(data)) return {}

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

export function useRoundMetadata(movies: readonly Movie[] | undefined, roundKey: number | string | null) {
  const idsKey = movies ? [...new Set(movies.map(movie => movie.id).filter(isMovieId))].slice(0, roundSize).join(',') : ''
  const [metadata, setMetadata] = useState<{ idsKey: string; roundKey: number | string; data: MovieMetadataById }>()

  useEffect(() => {
    if (!idsKey || roundKey === null) return

    const activeRound = roundKey
    const request = new AbortController()
    const { signal } = request
    const ids = idsKey.split(',')
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load(requestedIds: string[], previous: MovieMetadataById, failures = 0) {
      const incoming = await fetchMetadata(requestedIds, signal).catch(() => undefined)
      if (signal.aborted) return
      if (!incoming && failures + 1 < maxMetadataFailures && requestedIds.some(id => previous[id]?.pending)) {
        timer = setTimeout(() => { void load(requestedIds, previous, failures + 1) }, metadataPollDelay)
        return
      }

      const data = { ...previous }
      for (const id of requestedIds) {
        const entry = incoming?.[id]
        if (entry) data[id] = entry
        else if (data[id]?.pending) data[id] = { ...data[id], pending: false }
      }
      setMetadata({ idsKey, roundKey: activeRound, data })

      const pendingIds = requestedIds.filter(id => data[id]?.pending)
      if (pendingIds.length) timer = setTimeout(() => { void load(pendingIds, data) }, metadataPollDelay)
    }

    void load(ids, {})
    return () => {
      request.abort()
      clearTimeout(timer)
    }
  }, [idsKey, roundKey])

  return metadata && metadata.roundKey === roundKey && metadata.idsKey === idsKey ? metadata.data : {}
}
