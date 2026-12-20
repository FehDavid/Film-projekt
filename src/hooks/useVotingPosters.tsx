import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { movieEntry } from '../../shared/movie-id'
import type { MovieMetadataById } from '../../shared/movie-metadata'
import type { Movie } from '../movie-types'

const unavailableMobilePosters = new Set<string>()
const connectedPosterOrigins = new Set<string>()

function preconnectPoster(url: string) {
  const origin = url.match(/^https:\/\/(?:image\.reeldb\.io|image\.tmdb\.org)(?=\/)/)?.[0]
  if (!origin || connectedPosterOrigins.has(origin)) return
  connectedPosterOrigins.add(origin)
  const link = document.createElement('link')
  link.rel = 'preconnect'
  link.href = origin
  document.head.append(link)
}

function preferredPosterUrl(url: string | null | undefined) {
  if (!url || !matchMedia('(width < 37rem)').matches || unavailableMobilePosters.has(url)) return url
  return url.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/w500\//, 'https://image.tmdb.org/t/p/w342/')
}

// Each round remembers the poster variant shown during voting, including after rotation.
const PosterSources = createContext<Map<string, string | null> | null>(null)

export function RoundPosters({ children }: { children: ReactNode }) {
  const sources = useRef(new Map<string, string | null>())
  return <PosterSources value={sources.current}>{children}</PosterSources>
}

export function usePoster(original: string | null | undefined, unavailable = false) {
  const sources = useContext(PosterSources)
  const [failed, setFailed] = useState<string | null>(null)
  const preferred = original && sources?.has(original) ? sources.get(original) : preferredPosterUrl(original)
  const url = preferred && preferred === failed ? original : preferred
  const posterUrl = unavailable || url === failed ? null : url

  useLayoutEffect(() => {
    if (original) sources?.set(original, posterUrl ?? null)
  }, [sources, original, posterUrl])

  return {
    posterUrl,
    onError() {
      if (!url) return
      if (original && url !== original) unavailableMobilePosters.add(original)
      setFailed(url)
    },
  }
}

function preloadPoster(original: string, priority: 'high' | 'low', finish: (loaded: boolean) => void) {
  const url = preferredPosterUrl(original) ?? original
  preconnectPoster(url)
  const image = new Image()
  image.fetchPriority = priority
  image.onload = () => finish(true)
  image.onerror = () => {
    if (url !== original && image.src === url) {
      unavailableMobilePosters.add(original)
      image.src = original
    } else finish(false)
  }
  image.src = url
  return () => { image.onload = image.onerror = null }
}

export function useVotingPosters(roundKey: string | number | null, movies: Movie[], index: number, metadata: MovieMetadataById) {
  const [readyRound, setReadyRound] = useState<string | number | null>(null)
  const [failed, setFailed] = useState<string[]>([])
  const current = movies[index] && movieEntry(metadata, movies[index].id)
  const first = index === 0 ? current?.posterUrl : null
  const next = movies[index + 1] && movieEntry(metadata, movies[index + 1].id)?.posterUrl
  const opening = roundKey !== null && index === 0 && readyRound !== roundKey
  const preparingPoster = opening && Boolean(first || current?.pending)

  useEffect(() => { setFailed(previous => previous.length ? [] : previous) }, [roundKey])

  useEffect(() => {
    if (!opening) return
    // Late metadata must not replace an already visible card with the loader.
    if (!preparingPoster) {
      setReadyRound(roundKey)
      return
    }
    const timer = setTimeout(() => setReadyRound(roundKey), 800)
    return () => clearTimeout(timer)
  }, [roundKey, opening, preparingPoster])

  useEffect(() => {
    if (!preparingPoster || !first) return
    return preloadPoster(first, 'high', loaded => {
      if (!loaded) setFailed(previous => [...previous, first])
      setReadyRound(roundKey)
    })
  }, [roundKey, preparingPoster, first])

  useEffect(() => {
    if (roundKey === null || preparingPoster || index < 0 || !next) return
    return preloadPoster(next, 'low', loaded => {
      if (!loaded) setFailed(previous => [...previous, next])
    })
  }, [roundKey, index, preparingPoster, next])

  return { preparingPoster, posterFailed: Boolean(current?.posterUrl && failed.includes(current.posterUrl)) }
}
