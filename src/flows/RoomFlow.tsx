import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { RoomSnapshot, RoundSnapshot } from '../../shared/rooms'
import type { Familiarity, Genre } from '../movie-types'
import { useRoundMetadata } from '../movie-api'
import { NicknameField, FlowHeader, AssemblyCard } from '../components/Controls'
import { VotingCard } from '../components/VotingCard'
import { SharedResults } from '../components/Results'
import { RoundPosters, useVotingPosters } from '../hooks/useVotingPosters'
import { useAssemblyMessage } from '../hooks/useAssemblyMessage'
import { GenrePicker, FamiliarityPicker, SavedPreference } from '../components/Preferences'
import { LobbyList, RoundProgress } from '../components/RoomParticipants'
import { ConfirmRoomAction } from '../components/RoomConfirmation'
import { RoomInvite } from '../components/RoomInvite'
import { roomErrors } from '../room-errors'
import { useRoomActions } from '../hooks/useRoomActions'

interface RoomFlowProps {
  code: string
  initialSnapshot?: RoomSnapshot
  home: () => void
  solo: () => void
  onVotingChange: (voting: boolean) => void
}

export function RoomFlow({ code, initialSnapshot, home, solo, onVotingChange }: RoomFlowProps) {
  const {
    snapshot, terminal, hasToken, host, hasGuests, introRoundId, resultRoundId,
    busy, pending, loadError, retryLoad, actionError, clearPreferenceError,
    needsSync, httpUnavailable, liveUnavailable, refresh,
    confirmation, setConfirmation, confirmLobbyRemoval, confirmRoundRemoval, confirmRoomAction,
    submitNickname, startRound, submitPreference, saveVote,
  } = useRoomActions(code, initialSnapshot, home)
  const [nickname, setNickname] = useState('')
  const [preferenceStep, setPreferenceStep] = useState<'genres' | 'familiarity'>('genres')
  const [selectedGenres, setSelectedGenres] = useState<Genre[]>([])
  const [familiarity, setFamiliarity] = useState<Familiarity | null>(null)
  const main = useRef<HTMLElement>(null)
  const trimmedNickname = nickname.normalize('NFC').trim()
  const nicknameTooLong = Array.from(trimmedNickname).length > 24
  const viewer = snapshot?.viewer
  const stage = snapshot?.stage
  const round = snapshot?.round
  const roundId = snapshot?.roundId
  const nextMovieId = round?.voting?.nextMovieId
  const occupiedSeats = snapshot ? snapshot.participants.length
    + Number(!snapshot.participants.some(participant => participant.role === 'host')) : 0

  let screen: 'loading' | 'unavailable' | 'lobby' | 'invite' | 'started' | 'sittingOut' | 'removed' | 'movies' | 'results' | 'waiting' | 'genres' | 'familiarity' | 'closed' = 'loading'
  if (terminal) screen = 'unavailable'
  else if (stage === 'closed') screen = 'closed'
  else if (stage === 'lobby') screen = viewer ? 'lobby' : 'invite'
  else if (snapshot) {
    if (!viewer) screen = 'started'
    else if (!round) screen = 'sittingOut'
    else if (round.viewerRemoved) screen = 'removed'
    else if (stage === 'movies') screen = nextMovieId === null && round.result ? 'results' : 'movies'
    else screen = round.myPreference ? 'waiting' : preferenceStep
  }
  const votingInProgress = screen === 'movies' && typeof nextMovieId === 'string'
  const metadata = useRoundMetadata(screen === 'movies' || screen === 'results' ? round?.movies : undefined,
    roundId ?? null, round?.metadata)
  const currentIndex = round?.movies.findIndex(movie => movie.id === nextMovieId) ?? -1
  const { preparingPoster, posterFailed } = useVotingPosters(votingInProgress ? roundId ?? null : null,
    round?.movies ?? [], currentIndex, metadata)
  const finalPreference = pending === 'preference' && screen === 'familiarity'
    && round?.participants.every(participant => participant.removed || participant.id === viewer?.id || participant.submitted)
  const assembling = useAssemblyMessage(Boolean(finalPreference) || preparingPoster)
  const visibleError = actionError && actionError.stage === stage && actionError.roundId === roundId
    && (actionError.action !== 'preference' || screen === 'familiarity')
    && (actionError.action !== 'vote' || actionError.movieId === nextMovieId) ? actionError.message : null

  useLayoutEffect(() => {
    setPreferenceStep('genres')
    setSelectedGenres([])
    setFamiliarity(null)
  }, [roundId])

  useEffect(() => {
    if (!votingInProgress) main.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [screen, roundId, votingInProgress, assembling])

  useLayoutEffect(() => onVotingChange(votingInProgress), [onVotingChange, votingInProgress])

  function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!trimmedNickname || nicknameTooLong) return
    submitNickname(trimmedNickname)
  }

  function savePreference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (selectedGenres.length && familiarity && screen === 'familiarity') {
      submitPreference({ genres: selectedGenres, familiarity })
    }
  }

  function backToGenres() {
    clearPreferenceError()
    setPreferenceStep('genres')
  }

  if (assembling || preparingPoster) return <main className="site-width flow wide voting" ref={main}>
    <AssemblyCard visible={assembling} />
  </main>

  return <main className={`site-width flow${votingInProgress ? ' wide voting' : ''}`} ref={main}>
    <AssemblyCard hidden />
    {!votingInProgress && <button className="flow-back" disabled={screen === 'familiarity' && busy}
      onClick={screen === 'familiarity' ? backToGenres : home}>
      <ArrowLeft size={17} aria-hidden /> {screen === 'familiarity' ? 'Műfajok' : 'Kezdőlap'}
    </button>}
    {screen === 'unavailable' && terminal && <>
      <FlowHeader kicker="Társas mód" title="A szoba nem érhető el" />
      <p className="flow-alert" role="alert">{roomErrors[terminal]}</p>
    </>}
    {screen === 'loading' && <>
      <FlowHeader kicker="Társas mód" title="Várószoba" />
      {loadError ? <>
        <p className="flow-alert" role="alert">{loadError}</p>
        <button className="button secondary" onClick={retryLoad}>Újrapróbálás</button>
      </> : <p role="status">A szoba betöltése…</p>}
    </>}
    {screen === 'started' && <FlowHeader kicker="Társas mód" title="A kör már elindult">
      Akkor csatlakozhatsz, ha a házigazda visszatér a várószobába.
    </FlowHeader>}
    {screen === 'sittingOut' && <FlowHeader kicker="Társas mód" title="A következő körben játszhatsz">
      A házigazda ezt a kört más résztvevőkkel indította el.
    </FlowHeader>}
    {screen === 'removed' && <FlowHeader kicker="Társas mód" title="Kimaradtál ebből a körből">
      A házigazda nélküled folytatja a kört.
    </FlowHeader>}
    {screen === 'closed' && <>
      <FlowHeader kicker="Társas mód" title="A közös kör megszakadt">
        Ebben a körben már nincs szavazás. Egyedül továbbra is választhatsz filmet.
      </FlowHeader>
      <div className="flow-actions">
        <button className="button primary" onClick={solo}>Folytatás egyedül</button>
      </div>
    </>}
    {screen === 'genres' && <GenrePicker selected={selectedGenres} update={setSelectedGenres}
      next={() => setPreferenceStep('familiarity')} />}
    {screen === 'familiarity' && <FamiliarityPicker selected={familiarity} update={setFamiliarity} submit={savePreference}
      disabled={busy} submitLabel={pending === 'preference' ? 'Beküldés…' : 'Választás beküldése'} />}
    {screen === 'waiting' && round?.myPreference && <>
      <FlowHeader kicker="Társas mód" title="Várunk a többiekre">
        A közös válogatás megjelenik, amint minden résztvevő beküldte a választását.
      </FlowHeader>
      <SavedPreference preference={round.myPreference} />
    </>}
    <RoundPosters key={roundId}>
      {screen === 'movies' && round && (round.movies[currentIndex]
        ? <VotingCard movie={round.movies[currentIndex]} metadata={metadata} currentIndex={currentIndex} total={round.movies.length}
          context="Közös válogatás" expandedMessage={round.expanded ? 'Kibővítettük a válogatást, hogy tíz különböző filmből választhassatok.' : undefined}
          opening={Boolean(roundId && roundId === introRoundId)} posterFailed={posterFailed}
          saving={busy} onConfirm={saveVote} />
        : <SharedVotingStatus voting={round.voting} />)}
      {screen === 'results' && round?.result && <SharedResults key={roundId} result={round.result}
        metadata={metadata} fresh={Boolean(roundId && resultRoundId === roundId)} />}
    </RoundPosters>
    {(screen === 'lobby' || screen === 'invite') && snapshot && <>
      <FlowHeader kicker="Társas mód" title="Várószoba">
        {host ? snapshot.joinCode ? 'Oszd meg a szobakódot vagy küldd el a meghívólinket.' : 'Küldd el a meghívólinket.'
          : viewer ? 'A házigazda indítja majd a kört.' : 'Adj meg egy becenevet a csatlakozáshoz.'}
      </FlowHeader>
      {host && <div className="flow-panel">
        {snapshot.joinCode && <>
          <RoomInvite value={snapshot.joinCode} code />
          <div className="invite-divider muted">vagy</div>
        </>}
        <RoomInvite value={snapshot.inviteUrl} />
      </div>}
      {!viewer?.nickname && <form className="flow-panel" onSubmit={saveNickname}>
        <NicknameField value={nickname} update={setNickname} busy={busy} tooLong={nicknameTooLong} />
        <div className="flow-actions">
          <button className="button primary" disabled={!trimmedNickname || nicknameTooLong || busy}>
            {pending === 'nickname' ? 'Mentés…' : host ? 'Becenév mentése' : 'Csatlakozás'}
          </button>
        </div>
      </form>}
      {viewer && <section className="flow-panel" aria-labelledby="participants-title">
        <div className="lobby-heading">
          <h2 id="participants-title">Résztvevők</h2>
          <span className="muted" aria-live="polite">{occupiedSeats} / 10 hely foglalt</span>
        </div>
        <LobbyList participants={snapshot.participants} viewerId={viewer.id} host={host} busy={busy} remove={confirmLobbyRemoval} />
        {host && <div className="flow-actions">
          <button className="button primary next-action" disabled={!viewer.nickname || !hasGuests || busy} onClick={startRound}>
            {pending === 'start' ? 'Kör indítása…' : 'Kör indítása'}
          </button>
          {!hasGuests && <span className="muted">A kezdéshez legalább egy vendég csatlakozzon.</span>}
        </div>}
      </section>}
    </>}
    {visibleError && <p className="flow-alert" role="alert">{visibleError}</p>}
    {round && viewer && (screen === 'movies' || screen === 'waiting' || (host && (screen === 'genres' || screen === 'familiarity')))
      && <RoundProgress participants={round.participants} viewerId={viewer.id} busy={busy} voting={stage === 'movies'}
        remove={host && roundId ? confirmRoundRemoval : undefined} />}
    {viewer && hasToken && !terminal && host && roundId && <div className="flow-actions">
      <button className="button secondary" disabled={busy}
        onClick={() => setConfirmation({ kind: 'restart', roundId })}>
        {pending === 'restart' ? 'Visszatérés…' : screen === 'results' ? 'Új kör' : 'Vissza a várószobába'}
      </button>
      {(stage === 'genres' || (stage === 'movies' && !round?.result))
        && <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'close', roundId })}>
          {pending === 'close' ? 'Lezárás…' : 'Kör lezárása'}
        </button>}
    </div>}
    {viewer && hasToken && !terminal && <div className={host ? 'room-delete' : 'flow-actions'}>
      {host ? <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'delete' })}>
        {pending === 'delete' ? 'Törlés…' : 'Szoba törlése'}
      </button> : <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'leave' })}>
        {pending === 'leave' ? 'Kilépés…' : 'Kilépés a szobából'}
      </button>}
    </div>}
    <ConfirmRoomAction confirmation={!terminal && confirmation
      && (!('roundId' in confirmation) || confirmation.roundId === roundId) ? confirmation : null}
      completed={screen === 'results' || screen === 'closed'}
      cancel={() => setConfirmation(null)} confirm={confirmRoomAction} />
    {snapshot && !terminal && (needsSync || httpUnavailable || liveUnavailable) && <div className="flow-actions">
      <span className="muted" role="status">{needsSync ? 'Frissítjük a szobát, hogy ellenőrizzük a mentést.'
        : httpUnavailable ? 'A szoba átmenetileg nem érhető el. Újracsatlakozás…'
          : 'A szoba időnként automatikusan frissül.'}</span>
      <button className="button secondary" onClick={refresh}>Frissítés</button>
    </div>}
  </main>
}

function SharedVotingStatus({ voting }: { voting: RoundSnapshot['voting'] }) {
  if (!voting || voting.nextMovieId !== null) return <>
    <FlowHeader title="A közös válogatásotok" />
    <p role="status">A szavazás betöltése…</p>
  </>

  const complete = voting.completed === voting.total
  return <>
    <FlowHeader kicker="Társas mód" title={complete ? 'Mindenki leadta a szavazatát' : 'Várunk a többiekre'}>
      {complete ? 'A közös eredmény hamarosan megjelenik.' : 'Rögzítettük a szavazataidat.'}
    </FlowHeader>
  </>
}
