import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import type { MovieMetadata as ProviderMovieMetadata } from '../../shared/movie-metadata'
import { genres, type Movie } from '../movie-types'
import { StateIcon } from './Controls'
import { usePoster } from '../hooks/useVotingPosters'

const ratingFormat = new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function PosterFrame({ movie, url, onError, result = false }: {
  movie: Movie; url?: string | null; onError: () => void; result?: boolean
}) {
  return <div className={result ? 'result-poster' : 'movie-poster'}>
    <div className="poster-fallback" data-genre={movie.genres[0]} aria-hidden>
      <span className="poster-year">{movie.year}</span><span>{movie.title}</span>
    </div>
    {url && <PosterImage key={url} url={url} title={result ? '' : movie.title} onError={onError} />}
  </div>
}

function PosterImage({ url, title, onError }: { url: string; title: string; onError: () => void }) {
  const image = useRef<HTMLImageElement>(null)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    // Preloaded posters can already be available before the first paint.
    if (image.current?.complete && image.current.naturalWidth > 0) setReady(true)
  }, [])

  return <img ref={image} src={url} alt={title ? `${title} filmplakátja` : ''} decoding="async" fetchPriority={title ? 'high' : 'auto'}
    data-ready={ready} onLoad={() => setReady(true)} onError={onError} />
}

export function MovieCard({ movie, metadata, opening, posterFailed }: {
  movie: Movie
  opening: boolean
  posterFailed: boolean
  metadata?: ProviderMovieMetadata
}) {
  const title = useRef<HTMLHeadingElement>(null)
  const { posterUrl, onError } = usePoster(metadata?.posterUrl, posterFailed)

  useLayoutEffect(() => {
    const heading = title.current
    if (!heading) return
    const main = heading.closest('main')
    const progress = main?.querySelector('.progress')
    if (matchMedia('(width < 37rem), (height < 32rem)').matches) {
      progress?.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
    heading.focus({ preventScroll: true })

    // Reposition only on rotation, never on browser toolbar or poster size changes.
    const orientation = matchMedia('(orientation: landscape)')
    const onRotate = () => {
      if (!main || !progress || document.querySelector('dialog[open]')) return
      const copy = heading.closest<HTMLElement>('.movie-copy')
      if (copy && heading.getBoundingClientRect().top < copy.getBoundingClientRect().top) copy.scrollTop = 0
      const titleBounds = heading.getBoundingClientRect()
      const next = main.querySelector('.vote-next')?.getBoundingClientRect()
      if (titleBounds.top < 0 || titleBounds.bottom > innerHeight ||
        (next && next.bottom > innerHeight && progress.getBoundingClientRect().top > 0)) {
        progress.scrollIntoView({ block: 'start', behavior: 'instant' })
      }
    }
    orientation.addEventListener('change', onRotate)
    return () => orientation.removeEventListener('change', onRotate)
  }, [])

  return <article className={`movie-card${opening ? ' cinema-reveal' : ''}`}>
    <PosterFrame movie={movie} url={posterUrl} onError={onError} />
    <div className="movie-copy">
      <h2 ref={title} tabIndex={-1}>{movie.title}</h2>
      <MovieMetadata movie={movie} />
      <MovieRating metadata={metadata} />
      <ResultSynopsis synopsis={movie.synopsis} />
    </div>
  </article>
}

export function MovieMetadata({ movie }: { movie: Movie }) {
  const details = [String(movie.year), movie.genres.map(genre => genres[genre]).join(', ')]
  if (typeof movie.duration === 'number' && movie.duration > 0) details.splice(1, 0, `${movie.duration} perc`)
  return <p className="movie-meta">{details.filter(Boolean).join(' · ')}</p>
}

export function MovieRating({ metadata }: { metadata?: ProviderMovieMetadata }) {
  const rating = metadata?.imdbRating
  if (typeof rating === 'number' && Number.isFinite(rating)) {
    return <p className="movie-rating">IMDb <strong>{ratingFormat.format(rating)}/10</strong></p>
  }
  if (metadata?.pending) return <p className="movie-rating">IMDb-adatok betöltése…</p>
  return <p className="movie-rating">Nincs IMDb-adat</p>
}

export function ExpandableDetails({ className, label, ariaLabel, children }: {
  className: string; label: string; ariaLabel?: string; children: ReactNode
}) {
  async function revealInCard(details: HTMLDetailsElement) {
    const copy = details.closest<HTMLElement>('.movie-copy')
    if (!copy || !details.open) return

    // Only adjust the card's own viewport after a completed expansion.
    const scrollTop = copy.scrollTop
    await new Promise(requestAnimationFrame)
    const transitions = details.getAnimations({ subtree: true })
    await Promise.allSettled(transitions.map(animation => animation.finished))
    if (!details.isConnected || !details.open || scrollTop !== copy.scrollTop
      || transitions.some(animation => animation.playState !== 'finished')
      || !matchMedia('(min-width: 37rem)').matches) return

    const bounds = details.getBoundingClientRect()
    const viewport = copy.getBoundingClientRect()
    const overflow = Math.min(bounds.bottom - viewport.bottom, bounds.top - viewport.top)
    if (overflow > 0) copy.scrollTop += overflow
  }

  return <details className={className} onToggle={event => void revealInCard(event.currentTarget)}>
    <summary aria-label={ariaLabel}>
      <StateIcon><ChevronDown /><ChevronUp /></StateIcon>
      {label}
    </summary>
    <div className="detail-body"><div>{children}</div></div>
  </details>
}

export function ResultSynopsis({ synopsis }: { synopsis: string }) {
  if (!synopsis.trim()) return null
  return <ExpandableDetails className="result-synopsis" label="Miről szól?">
    <p>{synopsis}</p>
  </ExpandableDetails>
}
