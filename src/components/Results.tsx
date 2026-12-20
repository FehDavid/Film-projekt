import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { movieEntry } from '../../shared/movie-id'
import type { MovieMetadata as ProviderMovieMetadata, MovieMetadataById } from '../../shared/movie-metadata'
import { getResults, orderForDisplay, votes, type RankedMovieResult, type RoundResult, voteOptions } from '../results'
import type { Session } from '../session'
import { FlowHeader } from './Controls'
import { PosterFrame, MovieMetadata, MovieRating, ExpandableDetails, ResultSynopsis } from './MovieCard'
import { usePoster } from '../hooks/useVotingPosters'

const resultCopy: Record<RoundResult['kind'], { title: string; description: string }> = {
  winner: {
    title: 'Ma este ezt nézitek',
    description: 'Az első helyezett filmre mindenki „Megnézném” vagy „Talán” szavazatot adott.',
  },
  partial: {
    title: 'Ezek állnak a legközelebb a közös választáshoz',
    description: 'A sorrendet a „Megnézném” és a „Talán” szavazatok összege adja. Ha ez egyenlő, a több „Megnézném” szavazat dönt.',
  },
  tie: {
    title: 'Holtverseny az első helyen',
    description: 'Az első helyen álló filmek ugyanannyi „Megnézném” és ugyanannyi „Talán” szavazatot kaptak.',
  },
  empty: {
    title: 'Nincs közös találat',
    description: 'Egyik filmre sem érkezett „Megnézném” vagy „Talán” szavazat.',
  },
}

function ResultStage({ fresh, children }: { fresh: boolean; children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null)
  // Only the transition into results can start this sequence. Later image or room updates cannot.
  const [playing, setPlaying] = useState(() => fresh && !document.hidden
    && matchMedia('(prefers-reduced-motion: no-preference)').matches)

  useLayoutEffect(() => {
    if (fresh) stage.current?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [fresh])

  useLayoutEffect(() => {
    if (!playing || !stage.current) return
    let active = true
    const effects = stage.current.getAnimations({ subtree: true })
    void Promise.allSettled(effects.map(effect => effect.finished)).then(() => {
      if (active) setPlaying(false)
    })
    return () => { active = false }
  }, [playing])

  return <div ref={stage} className="round-results" data-revealing={playing || undefined}
    onPointerDownCapture={() => setPlaying(false)}
    onFocusCapture={event => { if (event.target.matches('summary')) setPlaying(false) }}>
    {children}
  </div>
}

interface ResultsProps {
  metadata: MovieMetadataById
  fresh: boolean
}

export function SharedResults({ result, metadata, fresh }: ResultsProps & { result: RoundResult }) {
  const { title, description } = resultCopy[result.kind]
  const { completed, shortlist, cutoffTied } = result
  return <ResultStage fresh={fresh && shortlist.length > 0}>
    <div className="result-intro">
      <FlowHeader kicker="Társas eredmény" title={title}>{description}</FlowHeader>
      <p className="result-participant-count muted">{completed} résztvevő adta le a szavazatait.</p>
      {cutoffTied && <p className="result-cutoff-note muted">
        A lista határán az eredeti filmsorrend döntött a holtversenyben.
      </p>}
    </div>
    {shortlist.length > 0 && <ResultShortlist shortlist={shortlist} metadata={metadata}
      renderVotes={entry => <GroupResultVotes result={entry} completed={completed} />} />}
  </ResultStage>
}

export function SoloResults({ session, metadata, fresh }: ResultsProps & { session: Session }) {
  const { movies, ballots } = session
  const { shortlist, cutoffTied } = getResults(movies, [{ name: 'Te', votes: ballots }])

  if (!shortlist.length) return <div className="result-card result-empty">
    <FlowHeader kicker="Egyéni válogatás" title="Nincs találat">
      Egyik filmre sem adtál „Megnézném” vagy „Talán” szavazatot.
    </FlowHeader>
  </div>

  return <ResultStage fresh={fresh}>
    <div className="result-intro">
      <FlowHeader kicker="Egyéni válogatás" title="A te válogatásod" />
      {cutoffTied && <p className="result-cutoff-note muted">Azonos szavazatnál a válogatás eredeti sorrendje döntött a listára kerülésről.</p>}
    </div>
    <ResultShortlist shortlist={shortlist} metadata={metadata} renderVotes={({ movie, details }) => <>
      <p className="result-positive"><strong>{votes[details[0].vote]}</strong></p>
      <ResultSynopsis synopsis={movie.synopsis} />
    </>} />
  </ResultStage>
}

function ResultShortlist({ shortlist, metadata, renderVotes }: {
  shortlist: RankedMovieResult[]
  metadata: MovieMetadataById
  renderVotes: (result: RankedMovieResult) => ReactNode
}) {
  return <ol className="result-shortlist" role="list" aria-label="Filmek rangsora">
    {orderForDisplay(shortlist, metadata).map(entry => <li key={entry.movie.id} value={entry.rank}>
      <ResultCard result={entry} metadata={movieEntry(metadata, entry.movie.id)}>{renderVotes(entry)}</ResultCard>
    </li>)}
  </ol>
}

function ResultCard({ result, metadata, children }: {
  result: RankedMovieResult
  metadata?: ProviderMovieMetadata
  children: ReactNode
}) {
  const titleId = useId()
  const { movie, rank } = result
  const { posterUrl, onError } = usePoster(metadata?.posterUrl)
  return <article className={`result-card${rank === 1 ? ' featured' : ''}`} aria-labelledby={titleId}>
    <PosterFrame movie={movie} url={posterUrl} onError={onError} result />
    <div className="result-film">
      <p className="result-rank">{rank}. hely</p>
      <h2 id={titleId}>{movie.title}</h2>
      <MovieMetadata movie={movie} />
      <MovieRating metadata={metadata} />
      {children}
    </div>
  </article>
}

function GroupResultVotes({ result, completed }: { result: RankedMovieResult; completed: number }) {
  const { movie, counts, details } = result
  return <>
    <p className="result-positive"><strong>{counts.watch + counts.maybe} / {completed}</strong> néző nyitott rá.</p>
    <dl className="result-counts" aria-label="Szavazatok összesítése">
      {voteOptions.map(vote => <div key={vote}><dt>{votes[vote]}</dt><dd>{counts[vote]}</dd></div>)}
    </dl>
    <ExpandableDetails className="vote-details" label="Szavazatok részletei" ariaLabel={`Szavazatok részletei – ${movie.title}`}>
      <ul>{details.map(({ name, vote }, index) => <li key={index}><strong>{name}</strong><span>{votes[vote]}</span></li>)}</ul>
    </ExpandableDetails>
  </>
}
