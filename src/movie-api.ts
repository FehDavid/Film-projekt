import { useEffect, useState } from 'react'
import type { MovieMetadataById } from '../shared/movie-metadata'
import { isMovieId, movieEntries, movieEntry } from '../shared/movie-id'
import { isMovie, isRecord } from './movie-data'
import { roundSize, type Movie, type MovieSelection, type Preference } from './movie-types'
import { requestDeadline } from './request-deadline'

const metadataPollDelay = 1500
const initialMetadataPollDelay = 400
const initialMetadataPollWindow = 2000
const maxMetadataPollDelay = 45_000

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
    const deadline = requestDeadline(2500, signal)
    try {
      const response = await fetch('/api/movies/solo-rounds', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: deadline.signal,
      })
      if (response.status === 502 || response.status === 504) continue
      if (response.status === 409) throw new Error('NOT_ENOUGH_MOVIES')
      if (!response.ok) return

      const data: unknown = await response.json()
      if (!isRecord(data) || typeof data.expanded !== 'boolean' || !Array.isArray(data.movies)
        || data.movies.length !== roundSize || !data.movies.every(isMovie)
        || new Set(data.movies.map(movie => movie.id)).size !== roundSize) return
      if (!isRecord(data.metadata)) return
      const metadata = readMetadata(data.metadata, data.movies.map(movie => movie.id))
      if (!data.movies.every(movie => {
        const entry = movieEntry(metadata, movie.id)
        return movie.synopsis.trim() && entry?.posterUrl?.startsWith('https://')
          && entry.imdbRating !== null && entry.imdbRating >= 1 && entry.imdbRating <= 10
      })) return
      return { movies: data.movies, expanded: data.expanded, metadata }
    } catch (error) {
      if (error instanceof Error && error.message === 'NOT_ENOUGH_MOVIES') throw error
      // Retry with the same round request ID after an interrupted connection.
    } finally {
      deadline.clear()
    }
  }
}

async function fetchMetadata(ids: string[], signal: AbortSignal): Promise<MovieMetadataById> {
  const query = new URLSearchParams({ ids: ids.join(',') })
  const deadline = requestDeadline(5000, signal)
  try {
    const response = await fetch(`/api/movies/metadata?${query}`, {
      cache: 'no-store', signal: deadline.signal,
    })
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      throw new Error('Movie metadata is temporarily unavailable')
    }
    if (!response.ok) return {}

    const data: unknown = await response.json()
    return isRecord(data) ? readMetadata(data, ids) : {}
  } finally {
    deadline.clear()
  }
}

function readMetadata(data: Record<string, unknown>, ids: string[]): MovieMetadataById {
  const metadata: MovieMetadataById = movieEntries()
  for (const id of ids) {
    const entry = movieEntry(data, id)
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
  const pendingKey = initial ? idsKey.split(',').filter(id => {
    const entry = movieEntry(initial, id)
    return !entry || entry.pending
  }).join(',') : idsKey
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
        const changes: MovieMetadataById = movieEntries()
        const stillPending: string[] = []
        for (const id of pendingIds) {
          const entry = movieEntry(incoming, id)
          changes[id] = entry ?? { posterUrl: null, imdbRating: null }
          if (entry?.pending) stillPending.push(id)
        }
        setMetadata(previous => ({
          idsKey, roundKey: activeRound,
          data: previous?.idsKey === idsKey && previous.roundKey === activeRound
            ? movieEntries(previous.data, changes) : changes,
        }))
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
  const data = movieEntries(initial)
  for (const [id, entry] of Object.entries(metadata.data)) {
    const seed = movieEntry(initial, id)
    if (seed && !seed.pending) continue
    data[id] = { ...entry, posterUrl: entry.posterUrl ?? seed?.posterUrl ?? null,
      imdbRating: entry.imdbRating ?? seed?.imdbRating ?? null }
  }
  return data
}
