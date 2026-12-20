import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import { movieEntries } from '../../shared/movie-id'
import { ArrowLeft } from 'lucide-react'
import { requestSoloRound, useRoundMetadata } from '../movie-api'
import type { Vote } from '../results'
import { beginVoting, recentSoloMovieIds, type Session } from '../session'
import { AssemblyCard } from '../components/Controls'
import { VotingCard } from '../components/VotingCard'
import { SoloResults } from '../components/Results'
import { RoundPosters, useVotingPosters } from '../hooks/useVotingPosters'
import { useAssemblyMessage } from '../hooks/useAssemblyMessage'
import { GenrePicker, FamiliarityPicker } from '../components/Preferences'
import { roomErrors } from '../room-errors'

interface FlowProps {
  session: Session
  update: Dispatch<SetStateAction<Session | null>>
  home: () => void
}

export function SoloFlow({ session, update, home }: FlowProps) {
  const { stage, movies, ballots, expanded, preference, offset } = session
  const [selecting, setSelecting] = useState(false)
  const [introOffset, setIntroOffset] = useState<number | null>(null)
  const [resultOffset, setResultOffset] = useState<number | null>(null)
  const [selectionFailed, setSelectionFailed] = useState(false)
  const [insufficient, setInsufficient] = useState(false)
  const selectionRequest = useRef<AbortController | null>(null)
  const currentIndex = Object.keys(ballots).length
  const { familiarity } = preference
  const backLabel = stage === 'familiarity' ? 'Műfajok' : 'Kezdőlap'
  const voting = stage === 'voting'
  const metadata = useRoundMetadata(voting || stage === 'results' ? movies : undefined, offset, session.metadata)
  const { preparingPoster, posterFailed } = useVotingPosters(voting ? offset : null, movies, currentIndex, metadata)
  const assembling = useAssemblyMessage(selecting || preparingPoster)

  useEffect(() => () => selectionRequest.current?.abort(), [])

  function back() {
    selectionRequest.current?.abort()
    selectionRequest.current = null
    setSelecting(false)
    setSelectionFailed(false)
    if (stage === 'familiarity') update({ ...session, stage: 'genres' })
    else home()
  }

  async function startVoting(nextOffset: number) {
    if (!familiarity || selectionRequest.current) return

    const request = new AbortController()
    selectionRequest.current = request
    setResultOffset(null)
    setSelecting(true)
    setSelectionFailed(false)

    try {
      const previousIds = recentSoloMovieIds(movies)
      const selection = await requestSoloRound({ genres: preference.genres, familiarity }, request.signal, previousIds)
      if (request.signal.aborted) return
      const next = beginVoting(session, nextOffset, selection)
      setIntroOffset(nextOffset)
      update(current => current === session ? next : current)
    } catch (error) {
      if (!request.signal.aborted) {
        setInsufficient(error instanceof Error && error.message === 'NOT_ENOUGH_MOVIES')
        setSelectionFailed(true)
      }
    } finally {
      if (selectionRequest.current === request) {
        selectionRequest.current = null
        if (!request.signal.aborted) setSelecting(false)
      }
    }
  }

  function submitPreference(event: FormEvent) {
    event.preventDefault()
    void startVoting(offset)
  }

  function castVote(vote: Vote) {
    const movie = movies[currentIndex]
    if (!movie) return
    if (currentIndex + 1 === movies.length) setResultOffset(offset)
    update({
      ...session, ballots: movieEntries(ballots, { [movie.id]: vote }),
      stage: currentIndex + 1 < movies.length ? 'voting' : 'results',
    })
  }

  if (assembling || preparingPoster) return <main className="site-width flow wide voting">
    <AssemblyCard visible={assembling} />
  </main>

  return <main className={`site-width flow${voting ? ' wide voting' : ''}`}>
    <AssemblyCard hidden />
    {!voting && <button className="flow-back" onClick={back}><ArrowLeft size={17} aria-hidden /> {backLabel}</button>}
    {stage === 'genres' && <GenrePicker selected={preference.genres}
      update={genres => update({ ...session, preference: { ...preference, genres } })}
      next={() => update({ ...session, stage: 'familiarity' })} />}
    {stage === 'familiarity' && <FamiliarityPicker selected={familiarity}
      update={familiarity => update({ ...session, preference: { ...preference, familiarity } })}
      submit={submitPreference} submitLabel={selecting ? 'Válogatás…' : 'Szavazás indítása'} disabled={selecting} />}
    <RoundPosters key={offset}>
      {voting && movies[currentIndex] && <VotingCard
        movie={movies[currentIndex]} metadata={metadata} currentIndex={currentIndex} total={movies.length}
        context="Egyéni válogatás" expandedMessage={expanded ? 'Kibővítettük a válogatást, hogy tíz különböző filmből választhass.' : undefined}
        opening={offset === introOffset} posterFailed={posterFailed} onConfirm={castVote} />}
      {stage === 'results' && <>
        <SoloResults session={session} metadata={metadata} fresh={resultOffset === offset} />
        <div className="flow-actions">
          <button className="button secondary" onClick={home}>Kezdőlap</button>
          <button className="button primary" disabled={selecting} onClick={() => { void startVoting(offset + 1) }}>
            {selecting ? 'Válogatás…' : 'Új válogatás'}
          </button>
        </div>
      </>}
    </RoundPosters>
    {selectionFailed && <p className="flow-alert" role="alert">{insufficient ? roomErrors.NOT_ENOUGH_MOVIES : 'Nem sikerült összeállítani a válogatást. Próbáld újra.'}</p>}
  </main>
}
