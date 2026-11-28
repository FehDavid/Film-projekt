import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Check, UserRound, X } from 'lucide-react'
import { io } from 'socket.io-client'
import type { MovieMetadata as ProviderMovieMetadata, MovieMetadataById } from '../shared/movie-metadata'
import type { RoomErrorCode, RoomSnapshot, RoundSnapshot } from '../shared/rooms'
import { genres, type Familiarity, type Genre, type Movie, type Preference } from './catalog'
import { requestSoloRound, useRoundMetadata } from './movie-api'
import { votes, type RankedMovieResult, type RoundResult, type Vote } from './results'
import {
  createRoom, getRoom, joinRoom, readRoomToken, removeRoundParticipant, RoomError, setRoomNickname, startRoom,
  submitRoomPreference, submitRoomVote,
} from './room-api'
import { beginVoting, loadSession, newSession, saveSession, type PlayMode, type Session } from './session'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow-condensed/latin-ext-700.css'
import './styles.css'
import './flow.css'

const genreEntries = Object.entries(genres) as [Genre, string][]
const voteOptions = Object.keys(votes) as Vote[]
const ratingFormat = new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const familiarityLabels: Record<Familiarity, string> = {
  known: 'Ismert filmet',
  hidden: 'Kevésbé ismert filmet',
  any: 'Jöhet mindkettő',
}
const familiarityOptions = Object.entries(familiarityLabels) as [Familiarity, string][]
const roomErrors: Record<RoomErrorCode, string> = {
  AUTH_REQUIRED: 'A szobakapcsolat lejárt. Nyisd meg újra a meghívót.',
  INVALID_INPUT: 'Adj meg egy 1–24 karakteres becenevet.',
  ROOM_NOT_FOUND: 'A szoba nem található. Ellenőrizd a meghívó linkjét.',
  ROOM_FULL: 'A szoba megtelt. Legfeljebb tízen csatlakozhatnak.',
  ROOM_STARTED: 'A kör már elindult.',
  HOST_ONLY: 'Ezt csak a házigazda teheti meg.',
  NOT_ENOUGH_PARTICIPANTS: 'A kör indításához legalább két résztvevőnek kell megadnia a becenevét.',
  ROUND_NOT_STARTED: 'A kör még nem indult el.',
  PREFERENCES_LOCKED: 'A választásodat már rögzítettük.',
  PARTICIPANT_REMOVED: 'A házigazda kihagyott ebből a körből.',
  PARTICIPANT_NOT_REMOVABLE: 'Ez a résztvevő már nem hagyható ki a körből.',
  VOTING_NOT_OPEN: 'A szavazás még nem indult el.',
  MOVIE_NOT_IN_ROUND: 'Ez a film nem szerepel ebben a válogatásban.',
  VOTE_OUT_OF_ORDER: 'A szavazás állapota megváltozott. Frissítjük a szobát.',
  VOTE_CONFLICT: 'Erre a filmre már rögzítettünk egy szavazatot.',
  TOKEN_CONFLICT: 'A csatlakozás nem sikerült. Próbáld meg egy másik böngészőből.',
  SERVICE_UNAVAILABLE: 'A szobaszolgáltatás átmenetileg nem érhető el. Próbáld újra.',
}

function roomErrorMessage(error: unknown) {
  return error instanceof RoomError ? roomErrors[error.code] ?? roomErrors.SERVICE_UNAVAILABLE : roomErrors.SERVICE_UNAVAILABLE
}

function App() {
  const [session, setSession] = useState<Session | null>(loadSession)
  const [room, setRoom] = useState<{ code: string; initialSnapshot?: RoomSnapshot } | null>(() => {
    const code = new URLSearchParams(location.search).get('room')
    return code === null ? null : { code }
  })
  const [creatingRoom, setCreatingRoom] = useState(false)
  const [createError, setCreateError] = useState('')
  const [roomVoting, setRoomVoting] = useState(false)
  const help = useRef<HTMLDialogElement>(null)
  const voteCount = session ? Object.keys(session.ballots).length : 0
  const pageKey = session ? session.stage + voteCount : 'home'
  const voting = room ? roomVoting : session?.stage === 'voting'

  useEffect(() => saveSession(session), [session])

  useEffect(() => {
    if (room) return
    const heading = document.querySelector<HTMLElement>('main .movie-copy h2') ?? document.querySelector<HTMLElement>('main h1')
    heading?.focus({ preventScroll: true })
  }, [pageKey, room])

  function home() {
    if (room) {
      const url = new URL(location.href)
      url.searchParams.delete('room')
      history.replaceState(history.state, '', url)
      setRoom(null)
      setRoomVoting(false)
      return
    }
    if (location.search) history.replaceState(null, '', location.pathname)
    setSession(null)
  }

  async function start(mode: PlayMode) {
    setCreateError('')
    if (mode === 'solo') {
      setSession(newSession())
      return
    }

    setCreatingRoom(true)
    try {
      const initialSnapshot = await createRoom()
      const url = new URL(location.href)
      url.searchParams.set('room', initialSnapshot.code)
      history.replaceState(history.state, '', url)
      setRoom({ code: initialSnapshot.code, initialSnapshot })
    } catch (error) {
      setCreateError(roomErrorMessage(error))
    } finally {
      setCreatingRoom(false)
    }
  }

  return <>
    <header className="site-header">
      <div className="site-width header-inner">
        {voting ? <span className="brand">Ma nálam <em>film</em></span> :
          <a className="brand" href="./" onClick={event => { event.preventDefault(); home() }}>
            Ma nálam <em>film</em>
          </a>}
        <button className="help-link" onClick={() => help.current?.showModal()}>
          Hogyan működik?
        </button>
      </div>
    </header>
    {room ? <RoomFlow key={room.code} {...room} home={home} onVotingChange={setRoomVoting} />
      : session ? <FilmFlow session={session} update={setSession} home={home} />
        : <Home onStart={start} creatingRoom={creatingRoom} error={createError} />}
    <dialog ref={help} aria-labelledby="help-title">
      <div className="dialog-heading">
        <h2 id="help-title">Hogyan működik?</h2>
        <form method="dialog"><button className="icon-button" aria-label="Bezárás"><X aria-hidden /></button></form>
      </div>
      <ol>
        <li>Egyéni módban add meg, milyen filmet keresel, majd szavazz a tíz kiválasztott filmre.</li>
        <li>Társas módban a meghívóval és egy becenévvel csatlakozhatsz. A házigazda indítja a kört. Ha mindenki elküldte a választását, ugyanarra a tíz filmre szavaztok. A kör végén a szoba résztvevői láthatják egymás szavazatait az ajánlott filmeknél.</li>
      </ol>
      <section className="film-sources" aria-labelledby="film-sources-title">
        <h3 id="film-sources-title">Filmadatok forrásai</h3>
        <p>A bővített filmkatalógus adatforrása a <a href="https://www.wikidata.org/wiki/Help:Data_access" target="_blank" rel="noreferrer">Wikidata</a>.</p>
        <p>A poszterhivatkozásokat és az IMDb-pontszámokat a <a href="https://reeldb.io/" target="_blank" rel="noreferrer">ReelDB</a> szolgáltatja.</p>
        <p>Egyes filmposzterek a TMDB-től származnak.</p>
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer"><img src="./tmdb-logo.svg" alt="The Movie Database" width="110" /></a>
        <p lang="en">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        <p>A korábban betöltött IMDb-pontszámok forrása Brian Fritz <a href="https://www.omdbapi.com/" target="_blank" rel="noreferrer">OMDb API-ja</a> is lehet (<a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noreferrer">CC BY-NC 4.0</a>).</p>
      </section>
    </dialog>
  </>
}

function Home({ onStart, creatingRoom, error }: { onStart: (mode: PlayMode) => void; creatingRoom: boolean; error: string }) {
  const [selectedMode, setSelectedMode] = useState<PlayMode | null>(null)

  return <main className="site-width home">
    <div className="home-copy">
      <h1 tabIndex={-1}>Kivel filmezel<br /><em>ma este?</em></h1>
      <p>Válaszd ki, milyen filmhez van kedved ma este.</p>
      <div className="mode-grid" role="group" aria-label="Játékmód választása">
        <button className="mode-card" aria-pressed={selectedMode === 'solo'} disabled={creatingRoom} onClick={() => setSelectedMode('solo')}>
          <span className="mode-people" aria-hidden="true"><UserRound size={40} /></span>
          <strong>Egyedül filmezek</strong><span className="mode-count">1 néző</span>
        </button>
        <button className="mode-card" aria-pressed={selectedMode === 'group'} disabled={creatingRoom} onClick={() => setSelectedMode('group')}>
          <span className="mode-people" aria-hidden="true"><UserRound size={34} /><UserRound size={40} /><UserRound size={34} /></span>
          <strong>Társasággal filmezünk</strong><span className="mode-count">2–10 néző</span>
        </button>
      </div>
      <div className="home-start-slot">
        <button className="button primary home-start" disabled={!selectedMode || creatingRoom}
          onClick={() => { if (selectedMode) onStart(selectedMode) }}>
          {creatingRoom ? 'Szoba létrehozása…' : 'Kezdés'}
        </button>
      </div>
      {selectedMode === 'group' && error && <p className="flow-alert" role="alert">{error}</p>}
    </div>
    <div className="home-visual">
      <img className="home-photo" src="./cinema.jpg" alt="Üres moziterem, a vetítő fénye a széksorok fölött" width="1536" height="1024" />
    </div>
  </main>
}

interface FlowProps {
  session: Session
  update: Dispatch<SetStateAction<Session | null>>
  home: () => void
}

function FilmFlow({ session, update, home }: FlowProps) {
  const { stage, movies, ballots, expanded, preference, offset } = session
  const [selecting, setSelecting] = useState(false)
  const selectionRequest = useRef<AbortController | null>(null)
  const currentIndex = Object.keys(ballots).length
  const { familiarity } = preference
  const backLabel = stage === 'familiarity' ? 'Műfajok' : 'Kezdőlap'
  const wide = stage === 'voting' || stage === 'results'
  const metadata = useRoundMetadata(wide ? movies : undefined, offset, session.metadata)
  const firstMovie = stage === 'voting' && currentIndex === 0 ? movies[0] : undefined
  const firstMetadata = firstMovie && metadata[firstMovie.id]
  const preparingPoster = useFirstPoster(firstMovie ? offset : null, firstMetadata)
  const assembling = useAssemblyMessage(selecting || preparingPoster)
  useNextPoster(stage === 'voting' ? metadata[movies[currentIndex + 1]?.id]?.posterUrl : undefined, preparingPoster)

  useEffect(() => () => selectionRequest.current?.abort(), [])
  useEffect(() => {
    if (firstMovie && !preparingPoster) document.querySelector<HTMLElement>('main .movie-copy h2')?.focus({ preventScroll: true })
  }, [firstMovie, preparingPoster])

  function back() {
    selectionRequest.current?.abort()
    selectionRequest.current = null
    setSelecting(false)
    if (stage === 'familiarity') update({ ...session, stage: 'genres' })
    else home()
  }

  async function startVoting(nextOffset: number) {
    if (!familiarity || selectionRequest.current) return

    const request = new AbortController()
    selectionRequest.current = request
    setSelecting(true)

    try {
      const selection = await requestSoloRound({ genres: preference.genres, familiarity }, request.signal)
      if (!request.signal.aborted) {
        update(current => current === session ? beginVoting(current, nextOffset, selection) : current)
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
    update({
      ...session, ballots: { ...ballots, [movie.id]: vote },
      stage: currentIndex + 1 < movies.length ? 'voting' : 'results',
    })
  }

  if (assembling) return <main className="site-width flow wide voting"><AssemblyCard /></main>
  if (preparingPoster) return <main className="site-width flow wide voting"><AssemblyCard hidden /></main>

  return <main className={`site-width flow${wide ? ' wide' : ''}${stage === 'voting' ? ' voting' : ''}`}>
    {stage !== 'voting' && <button className="flow-back" onClick={back}><ArrowLeft size={17} aria-hidden /> {backLabel}</button>}
    {stage === 'genres' && <GenrePicker selected={preference.genres}
      update={genres => update({ ...session, preference: { ...preference, genres } })}
      next={() => update({ ...session, stage: 'familiarity' })} />}
    {stage === 'familiarity' && <FamiliarityPicker selected={familiarity}
      update={familiarity => update({ ...session, preference: { ...preference, familiarity } })}
      submit={submitPreference} submitLabel={selecting ? 'Válogatás…' : 'Szavazás indítása'} disabled={selecting} />}
    {stage === 'voting' && movies[currentIndex] && <>
      <FlowHeader title="Szavazz a filmekre" />
      <Progress value={currentIndex + 1} total={movies.length} label="film" context="Egyéni válogatás" />
      <MovieCard key={movies[currentIndex].id} movie={movies[currentIndex]} metadata={metadata[movies[currentIndex].id]} />
      <VoteControls key={`vote-${movies[currentIndex].id}`} onConfirm={castVote} last={currentIndex === movies.length - 1} />
      {expanded && currentIndex === 0 && <p className="flow-alert">Kibővítettük a válogatást, hogy tíz különböző filmből választhass.</p>}
    </>}
    {stage === 'results' && <>
      <SoloResults session={session} metadata={metadata} />
      <div className="flow-actions">
        <button className="button secondary" onClick={home}>Kezdőlap</button>
        <button className="button primary" disabled={selecting} onClick={() => { void startVoting(offset + 1) }}>
          {selecting ? 'Válogatás…' : 'Új válogatás'}
        </button>
      </div>
    </>}
  </main>
}

function GenrePicker({ selected, update, next }: { selected: Genre[]; update: (genres: Genre[]) => void; next: () => void }) {
  function toggleGenre(genre: Genre) {
    const changed = selected.includes(genre) ? selected.filter(value => value !== genre) : [...selected, genre]
    if (changed.length <= 3) update(changed)
  }

  return <>
    <FlowHeader kicker="1 / 2 · Beállítások" title="Milyen műfajhoz van kedved?">
      Válassz legalább egy, legfeljebb három műfajt.
    </FlowHeader>
    <div className="choice-grid">
      {genreEntries.map(([genre, label]) => {
        const pressed = selected.includes(genre)
        return <button key={genre} className="choice-button" aria-pressed={pressed}
          disabled={!pressed && selected.length === 3} onClick={() => toggleGenre(genre)}>
          <span>{label}</span>
        </button>
      })}
    </div>
    <div className="flow-actions">
      <span className="muted" aria-live="polite">{selected.length} / 3 kiválasztva</span>
      <button className="button primary" disabled={!selected.length} onClick={next}>Tovább</button>
    </div>
  </>
}

interface FamiliarityPickerProps {
  selected: Familiarity | null
  update: (familiarity: Familiarity) => void
  submit: (event: FormEvent<HTMLFormElement>) => void
  submitLabel: string
  disabled?: boolean
}

function FamiliarityPicker({ selected, update, submit, submitLabel, disabled }: FamiliarityPickerProps) {
  return <>
    <FlowHeader kicker="2 / 2 · Beállítások" title="Mennyire ismert filmet keresel?" />
    <form onSubmit={submit}>
      <div className="familiarity-list" role="group" aria-label="A film ismertsége">
        {familiarityOptions.map(([value, label]) =>
          <button type="button" key={value} className="familiarity-option" aria-pressed={selected === value}
            disabled={disabled} onClick={() => update(value)}>
            <span>{label}</span>
          </button>,
        )}
      </div>
      <div className="flow-actions"><button className="button primary" disabled={!selected || disabled}>{submitLabel}</button></div>
    </form>
  </>
}

function VoteControls({ onConfirm, last, saving = false }: { onConfirm: (vote: Vote) => void; last: boolean; saving?: boolean }) {
  const [selected, setSelected] = useState<Vote | null>(null)

  return <>
    <div className="vote-grid" role="group" aria-label="Szavazat">
      {voteOptions.map(vote => <button key={vote} className="vote-button" data-vote={vote}
        aria-pressed={selected === vote} disabled={saving} onClick={() => setSelected(vote)}>
        {votes[vote]}<Check className="vote-check" size={14} aria-hidden />
      </button>)}
    </div>
    <div className="vote-actions">
      <button className="button primary vote-next" disabled={!selected || saving}
        onClick={event => { if (selected && event.detail <= 1) onConfirm(selected) }}>
        {saving ? 'Mentés…' : last ? 'Szavazás befejezése' : 'Tovább'}
      </button>
    </div>
  </>
}

type RoomAction = 'nickname' | 'start' | 'preference' | 'removal' | 'vote'

interface RoomFlowProps {
  code: string
  initialSnapshot?: RoomSnapshot
  home: () => void
  onVotingChange: (voting: boolean) => void
}

function RoomFlow({ code, initialSnapshot, home, onVotingChange }: RoomFlowProps) {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(initialSnapshot ?? null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState<{ action: RoomAction; stage: RoomSnapshot['stage']; movieId?: string; message: string } | null>(null)
  const [connectionOffline, setConnectionOffline] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<RoomAction | null>(null)
  const [nickname, setNickname] = useState('')
  const [preferenceStep, setPreferenceStep] = useState<'genres' | 'familiarity'>('genres')
  const [selectedGenres, setSelectedGenres] = useState<Genre[]>([])
  const [familiarity, setFamiliarity] = useState<Familiarity | null>(null)
  const actionInFlight = useRef(false)
  const main = useRef<HTMLElement>(null)
  const retryConnection = useRef<(() => void) | null>(null)
  const trimmedNickname = nickname.trim()
  const nicknameTooLong = Array.from(trimmedNickname).length > 24
  const viewer = snapshot?.viewer
  const token = viewer ? readRoomToken(code) : null
  const host = viewer?.role === 'host'
  const stage = snapshot?.stage
  const round = snapshot?.round
  const nextMovieId = round?.voting?.nextMovieId
  const occupiedSeats = snapshot ? snapshot.participants.length
    + Number(!snapshot.participants.some(participant => participant.role === 'host')) : 0

  let screen: 'loading' | 'lobby' | 'invite' | 'started' | 'removed' | 'movies' | 'results' | 'waiting' | 'genres' | 'familiarity' = 'loading'
  if (stage === 'lobby') screen = viewer ? 'lobby' : 'invite'
  else if (snapshot) {
    if (!viewer || !round) screen = 'started'
    else if (round.viewerRemoved) screen = 'removed'
    else if (stage === 'movies') screen = nextMovieId === null && round.result ? 'results' : 'movies'
    else screen = round.myPreference ? 'waiting' : preferenceStep
  }
  const votingInProgress = screen === 'movies' && typeof nextMovieId === 'string'
  const metadata = useRoundMetadata(screen === 'movies' || screen === 'results' ? round?.movies : undefined,
    snapshot?.roundId ?? null, round?.metadata)
  const firstMovie = votingInProgress && round?.movies[0]?.id === nextMovieId ? round?.movies[0] : undefined
  const preparingPoster = useFirstPoster(firstMovie ? snapshot?.roundId ?? null : null,
    firstMovie && metadata[firstMovie.id])
  const finalPreference = pending === 'preference' && screen === 'familiarity'
    && round?.participants.every(participant => participant.removed || participant.id === viewer?.id || participant.submitted)
  const assembling = useAssemblyMessage(Boolean(finalPreference) || preparingPoster)
  const upcomingMovie = votingInProgress && round
    ? round.movies[round.movies.findIndex(movie => movie.id === nextMovieId) + 1] : undefined
  useNextPoster(upcomingMovie && metadata[upcomingMovie.id]?.posterUrl, preparingPoster)
  const visibleError = actionError && actionError.stage === stage
    && (actionError.action !== 'preference' || screen === 'familiarity')
    && (actionError.action !== 'vote' || actionError.movieId === nextMovieId) ? actionError.message : null

  const updateSnapshot = useCallback((next: RoomSnapshot) => {
    setSnapshot(current => current && current.revision > next.revision ? current : next)
  }, [])

  useEffect(() => {
    if (initialSnapshot) return
    const request = new AbortController()
    const savedToken = readRoomToken(code)

    getRoom(code, savedToken, request.signal).catch(error => {
      if (savedToken && error instanceof RoomError && error.code === 'AUTH_REQUIRED') {
        return getRoom(code, null, request.signal)
      }
      throw error
    }).then(next => {
      if (!request.signal.aborted) updateSnapshot(next)
    }).catch(error => {
      if (!request.signal.aborted) setLoadError(roomErrorMessage(error))
    })

    return () => request.abort()
  }, [attempt, code, initialSnapshot, updateSnapshot])

  useEffect(() => {
    if (!token) return
    const socket = io({ auth: { code, token }, autoConnect: false })
    let request: AbortController | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let retryDelay = 1000

    function clearRetry() {
      clearTimeout(retryTimer)
      retryTimer = undefined
      retryDelay = 1000
    }

    function retry() {
      if (socket.connected) refresh()
      else if (!socket.active) socket.connect()
    }

    function scheduleRetry() {
      if (retryTimer !== undefined) return
      retryTimer = setTimeout(() => {
        retryTimer = undefined
        retry()
      }, retryDelay)
      retryDelay = Math.min(retryDelay * 2, 8000)
    }

    function refresh() {
      request?.abort()
      const latest = new AbortController()
      request = latest
      getRoom(code, token, latest.signal).then(next => {
        if (latest.signal.aborted) return
        clearRetry()
        updateSnapshot(next)
        setConnectionOffline(!socket.connected)
      }).catch(error => {
        if (latest.signal.aborted) return
        setConnectionOffline(true)
        if (error instanceof RoomError && error.code === 'SERVICE_UNAVAILABLE') scheduleRetry()
      })
    }

    function offline() {
      request?.abort()
      setConnectionOffline(true)
    }

    function connectionError(error: Error & { data?: { code?: string } }) {
      offline()
      if (!socket.active && error.data?.code === 'SERVICE_UNAVAILABLE') scheduleRetry()
    }

    retryConnection.current = () => {
      clearRetry()
      if (!socket.connected && !socket.active) socket.connect()
      refresh()
    }
    socket.on('connect', refresh)
    socket.on('room:changed', refresh)
    socket.on('disconnect', offline)
    socket.on('connect_error', connectionError)
    socket.connect()

    return () => {
      request?.abort()
      clearRetry()
      socket.off('connect', refresh)
      socket.off('room:changed', refresh)
      socket.off('disconnect', offline)
      socket.off('connect_error', connectionError)
      socket.disconnect()
      retryConnection.current = null
    }
  }, [code, token, updateSnapshot])

  useEffect(() => {
    const heading = main.current?.querySelector<HTMLElement>('.movie-copy h2') ?? main.current?.querySelector('h1')
    heading?.focus({ preventScroll: true })
  }, [screen, nextMovieId, assembling, preparingPoster])

  useLayoutEffect(() => onVotingChange(votingInProgress), [onVotingChange, votingInProgress])

  async function runRoomAction(action: RoomAction, request: () => Promise<RoomSnapshot>, movieId?: string) {
    if (!stage || actionInFlight.current) return
    actionInFlight.current = true
    setPending(action)
    setActionError(null)
    try {
      updateSnapshot(await request())
    } catch (error) {
      let message = roomErrorMessage(error)
      const errorCode = error instanceof RoomError ? error.code : 'SERVICE_UNAVAILABLE'
      if (action === 'preference' && errorCode === 'INVALID_INPUT') {
        message = 'Válassz egy–három műfajt, és add meg, mennyire ismert filmet keresel.'
      }
      if (action === 'vote' && (errorCode === 'SERVICE_UNAVAILABLE' || errorCode === 'INVALID_INPUT')) {
        message = 'A szavazat mentése nem sikerült. Próbáld újra.'
      }
      if (action === 'vote' && (errorCode === 'VOTE_CONFLICT' || errorCode === 'VOTE_OUT_OF_ORDER')) retryConnection.current?.()
      setActionError({ action, stage, movieId, message })
    } finally {
      actionInFlight.current = false
      setPending(null)
    }
  }

  function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!trimmedNickname || nicknameTooLong) return
    void runRoomAction('nickname', () => host && token
      ? setRoomNickname(code, token, trimmedNickname)
      : joinRoom(code, trimmedNickname))
  }

  function startRound() {
    if (!snapshot || !host || !viewer.nickname || !token || snapshot.participants.length < 2) return
    void runRoomAction('start', () => startRoom(code, token))
  }

  function savePreference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedGenres.length || !familiarity || !token || screen !== 'familiarity') return
    void runRoomAction('preference', () => submitRoomPreference(code, token, { genres: selectedGenres, familiarity }))
  }

  function removeParticipant(participantId: string) {
    if (!host || !token || stage !== 'genres') return
    void runRoomAction('removal', () => removeRoundParticipant(code, token, participantId))
  }

  function saveVote(vote: Vote) {
    if (screen !== 'movies' || !token || !nextMovieId) return
    void runRoomAction('vote', () => submitRoomVote(code, token, nextMovieId, vote), nextMovieId)
  }

  function backToGenres() {
    if (actionError?.action === 'preference') setActionError(null)
    setPreferenceStep('genres')
  }

  if (assembling || preparingPoster) return <main className="site-width flow wide voting" ref={main}>
    <AssemblyCard hidden={!assembling} />
  </main>

  return <main className={`site-width flow${votingInProgress ? ' wide voting' : ''}`} ref={main}>
    {!votingInProgress && <button className="flow-back" disabled={screen === 'familiarity' && pending === 'preference'}
      onClick={screen === 'familiarity' ? backToGenres : home}>
      <ArrowLeft size={17} aria-hidden /> {screen === 'familiarity' ? 'Műfajok' : 'Kezdőlap'}
    </button>}
    {!snapshot && <>
      <FlowHeader kicker="Társas mód" title="Várószoba" />
      {loadError ? <>
        <p className="flow-alert" role="alert">{loadError}</p>
        <button className="button secondary" onClick={() => { setLoadError(''); setAttempt(attempt + 1) }}>Újrapróbálás</button>
      </> : <p role="status">A szoba betöltése…</p>}
    </>}
    {screen === 'started' && <FlowHeader kicker="Társas mód" title="A kör már elindult" />}
    {screen === 'removed' && <FlowHeader kicker="Társas mód" title="Kimaradtál ebből a körből">
      A házigazda nélküled folytatja a kört.
    </FlowHeader>}
    {screen === 'genres' && <GenrePicker selected={selectedGenres} update={setSelectedGenres}
      next={() => setPreferenceStep('familiarity')} />}
    {screen === 'familiarity' && <FamiliarityPicker selected={familiarity} update={setFamiliarity} submit={savePreference}
      disabled={pending !== null} submitLabel={pending === 'preference' ? 'Beküldés…' : 'Választás beküldése'} />}
    {screen === 'waiting' && round?.myPreference && <>
      <FlowHeader kicker="Társas mód" title="Várunk a többiekre">
        A közös válogatás megjelenik, amint minden résztvevő beküldte a választását.
      </FlowHeader>
      <SavedPreference preference={round.myPreference} />
    </>}
    {screen === 'movies' && round && <SharedRoundVoting round={round} metadata={metadata} saving={pending !== null} onConfirm={saveVote} />}
    {screen === 'results' && round?.result && <SharedResults result={round.result} metadata={metadata} />}
    {snapshot?.stage === 'lobby' && <>
      <FlowHeader kicker="Társas mód" title="Várószoba">
        {host ? 'Küldd el a meghívót a többieknek, majd indítsd el a kört.'
          : viewer ? 'A házigazda indítja majd a kört.' : 'Adj meg egy becenevet a csatlakozáshoz.'}
      </FlowHeader>
      {host && <div className="flow-panel"><RoomInvite url={snapshot.inviteUrl} /></div>}
      {!viewer?.nickname && <form className="flow-panel" onSubmit={saveNickname}>
        <div className="field">
          <label htmlFor="nickname">Beceneved</label>
          <input required id="nickname" autoComplete="nickname" placeholder="Írd be a neved" value={nickname} disabled={pending === 'nickname'}
            aria-invalid={nicknameTooLong} aria-describedby={nicknameTooLong ? 'nickname-limit' : undefined}
            onChange={event => setNickname(event.target.value)} />
          {nicknameTooLong && <span id="nickname-limit" className="muted">A becenév legfeljebb 24 karakter lehet.</span>}
        </div>
        <div className="flow-actions">
          <button className="button primary" disabled={!trimmedNickname || nicknameTooLong || pending !== null}>
            {pending === 'nickname' ? 'Mentés…' : host ? 'Becenév mentése' : 'Csatlakozás'}
          </button>
        </div>
      </form>}
      {viewer && <section className="flow-panel" aria-labelledby="participants-title">
        <div className="lobby-heading">
          <h2 id="participants-title">Résztvevők</h2>
          <span className="muted" aria-live="polite">{occupiedSeats} / 10 hely foglalt</span>
        </div>
        {snapshot.participants.length > 0 && <ul className="participant-list">
          {snapshot.participants.map(participant => <li key={participant.id}>
            <strong className="participant-name">{participant.nickname}</strong>
            <span className="participant-tag">{participant.role === 'host' ? 'Házigazda' : 'Vendég'}{participant.id === viewer.id ? ' · Te' : ''}</span>
          </li>)}
        </ul>}
        {host && <div className="flow-actions">
          <button className="button primary" disabled={!viewer.nickname || snapshot.participants.length < 2 || pending !== null} onClick={startRound}>
            {pending === 'start' ? 'Kör indítása…' : 'Kör indítása'}
          </button>
          {snapshot.participants.length < 2 && <span className="muted">A kezdéshez legalább két becenév szükséges.</span>}
        </div>}
      </section>}
    </>}
    {visibleError && <p className="flow-alert" role="alert">{visibleError}</p>}
    {round && viewer && (screen === 'waiting' || (host && (screen === 'genres' || screen === 'familiarity')))
      && <RoundProgress participants={round.participants} viewerId={viewer.id} busy={pending !== null}
        remove={host ? removeParticipant : undefined} />}
    {viewer && connectionOffline && <div className="flow-actions">
      <span className="muted" role="status">Az élő kapcsolat megszakadt. Újracsatlakozás…</span>
      <button className="button secondary" onClick={() => retryConnection.current?.()}>Frissítés</button>
    </div>}
  </main>
}

function SavedPreference({ preference }: { preference: Preference }) {
  return <p className="muted"><strong>Rögzített választásod</strong> · {preference.genres.map(genre => genres[genre]).join(', ')} · {familiarityLabels[preference.familiarity]}</p>
}

interface RoundProgressProps {
  participants: RoundSnapshot['participants']
  viewerId: string
  busy: boolean
  remove?: (participantId: string) => void
}

function RoundProgress({ participants, viewerId, busy, remove }: RoundProgressProps) {
  const active = participants.filter(participant => !participant.removed)
  const submitted = active.filter(participant => participant.submitted).length

  return <section className="flow-panel round-progress" aria-labelledby="round-participants-title">
    <div className="lobby-heading">
      <h2 id="round-participants-title">Résztvevők</h2>
      <span className="muted" role="status">{submitted} / {active.length} válasz beérkezett</span>
    </div>
    <ul className="participant-list">
      {participants.map(participant => {
        const self = participant.id === viewerId
        const status = participant.removed ? 'Kihagyva' : participant.submitted ? 'Beküldve' : 'Még választ'
        return <li key={participant.id}>
          <strong className="participant-name">{participant.nickname}</strong>
          <div className="participant-actions">
            <span className="participant-tag">{status}{self ? ' · Te' : ''}</span>
            {remove && active.length > 2 && !self && !participant.submitted && !participant.removed
              && <button className="button secondary" disabled={busy} aria-label={`${participant.nickname} kihagyása a körből`}
                onClick={() => remove(participant.id)}>Kihagyás</button>}
          </div>
        </li>
      })}
    </ul>
  </section>
}

interface SharedRoundVotingProps {
  round: RoundSnapshot
  metadata: MovieMetadataById
  saving: boolean
  onConfirm: (vote: Vote) => void
}

function SharedRoundVoting({ round, metadata, saving, onConfirm }: SharedRoundVotingProps) {
  const { movies, voting } = round
  const currentIndex = movies.findIndex(movie => movie.id === voting?.nextMovieId)
  const movie = movies[currentIndex]
  if (movie) return <>
    <FlowHeader title="Szavazz a filmekre" />
    <Progress value={currentIndex + 1} total={movies.length} label="film" context="Közös válogatás" />
    <MovieCard key={movie.id} movie={movie} metadata={metadata[movie.id]} />
    <VoteControls key={`vote-${movie.id}`} onConfirm={onConfirm} last={currentIndex === movies.length - 1} saving={saving} />
    {round.expanded && currentIndex === 0 && <p className="flow-alert">Kibővítettük a válogatást, hogy tíz különböző filmből választhassatok.</p>}
  </>

  if (!voting || voting.nextMovieId !== null) return <>
    <FlowHeader title="A közös válogatásotok" />
    <p role="status">A szavazás betöltése…</p>
  </>

  const complete = voting.completed === voting.total
  return <>
    <FlowHeader kicker="Társas mód" title={complete ? 'Mindenki leadta a szavazatát' : 'Várunk a többiekre'}>
      {complete ? 'A közös eredmény hamarosan megjelenik.' : 'Rögzítettük a szavazataidat.'}
    </FlowHeader>
    <p className="muted" role="status">{voting.completed} / {voting.total} résztvevő végzett a szavazással.</p>
  </>
}

const resultCopy: Record<RoundResult['kind'], { title: string; description: string }> = {
  winner: {
    title: 'Közös választás',
    description: 'Az első helyezett filmre mindenki „Megnézném” vagy „Talán” szavazatot adott.',
  },
  partial: {
    title: 'Legközelebbi találat',
    description: 'A sorrendet a „Megnézném” és a „Talán” szavazatok összege adja. Ha ez egyenlő, a több „Megnézném” szavazat dönt.',
  },
  tie: {
    title: 'Holtverseny az első helyen',
    description: 'Az első helyen álló filmek ugyanannyi „Megnézném” és ugyanannyi „Talán” szavazatot kaptak.',
  },
  empty: {
    title: 'Nincs közös találat',
    description: 'Egyik filmre sem érkezett „Megnézném” vagy „Talán” szavazat. A kezdőlapon új szobát indíthattok.',
  },
}

function SharedResults({ result, metadata }: { result: RoundResult; metadata: MovieMetadataById }) {
  const { title, description } = resultCopy[result.kind]
  const { completed, shortlist, cutoffTied } = result
  const isTopThree = shortlist.length === 3
  return <div className="shared-results">
    <FlowHeader kicker="Társas eredmény" title={isTopThree ? 'Top 3 film' : title}>
      {!isTopThree && description}
    </FlowHeader>
    {isTopThree && <p className="result-summary muted"><strong>{title}.</strong> {description}</p>}
    <p className="result-participant-count muted">{completed} résztvevő adta le a szavazatait.</p>
    {cutoffTied && <p className="result-cutoff-note muted">
      A lista határán az eredeti filmsorrend döntött a holtversenyben.
    </p>}
    {shortlist.length > 0 && <ol className="result-shortlist" role="list" aria-label="Filmek rangsora">
      {shortlist.map(entry => <li key={entry.movie.id} value={entry.rank}>
        <SharedResultCard result={entry} completed={completed} metadata={metadata[entry.movie.id]} />
      </li>)}
    </ol>}
  </div>
}

function SharedResultCard({ result, completed, metadata }: {
  result: RankedMovieResult
  completed: number
  metadata?: ProviderMovieMetadata
}) {
  const titleId = useId()
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null)
  const { movie, counts, details, rank } = result
  const posterUrl = metadata?.posterUrl
  return <article className={`result-card${rank === 1 ? ' featured' : ''}`} aria-labelledby={titleId}>
    <p className="result-rank">{rank}. hely</p>
    <div className="result-card-header">
      {posterUrl && posterUrl !== failedPosterUrl &&
        <img className="result-poster" src={posterUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedPosterUrl(posterUrl)} />}
      <div className="result-film">
        <h2 id={titleId}>{movie.title}</h2>
        <MovieMetadata movie={movie} />
        <MovieRating metadata={metadata} />
      </div>
    </div>
    <p className="result-positive"><strong>{counts.watch + counts.maybe} / {completed}</strong> néző nyitott rá.</p>
    <dl className="result-counts" aria-label="Szavazatok összesítése">
      {voteOptions.map(vote => <div key={vote}><dt>{votes[vote]}</dt><dd>{counts[vote]}</dd></div>)}
    </dl>
    <details className="vote-details">
      <summary aria-label={`Szavazatok részletei – ${movie.title}`}>Szavazatok részletei</summary>
      <ul>{details.map(({ name, vote }, index) => <li key={index}><strong>{name}</strong><span>{votes[vote]}</span></li>)}</ul>
    </details>
  </article>
}

function RoomInvite({ url }: { url: string }) {
  const [copyStatus, setCopyStatus] = useState('')
  const inviteInput = useRef<HTMLInputElement>(null)

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyStatus('Link másolva.')
    } catch {
      inviteInput.current?.focus()
      inviteInput.current?.select()
      setCopyStatus('A linket kijelöltük. Innen kézzel másolhatod.')
    }
  }

  return <div className="field">
    <label htmlFor="invite">Meghívó link</label>
    <div className="invite-row">
      <input ref={inviteInput} readOnly id="invite" value={url} />
      <button type="button" className="button secondary" onClick={copyInvite}>Másolás</button>
    </div>
    {copyStatus && <span className="muted" role="status">{copyStatus}</span>}
  </div>
}

function FlowHeader({ kicker, title, children }: { kicker?: string; title: string; children?: ReactNode }) {
  return <div className="flow-header">
    {kicker && <p className="flow-kicker">{kicker}</p>}
    <h1 tabIndex={-1}>{title}</h1>
    {children && <p>{children}</p>}
  </div>
}

function Progress({ value, total, label, context }: { value: number; total: number; label: string; context?: string }) {
  const caption = `${value} / ${total} ${label}`
  return <div className="progress">
    <div className="progress-caption">
      <span aria-live="polite">{caption}</span>
      {context && <span>{context}</span>}
    </div>
    <progress value={value} max={total} aria-label={caption} />
  </div>
}

function useAssemblyMessage(waiting: boolean) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!waiting) {
      setVisible(false)
      return
    }
    const timer = setTimeout(() => setVisible(true), 250)
    return () => clearTimeout(timer)
  }, [waiting])
  return waiting && visible
}

const unavailableMobilePosters = new Set<string>()

function preferredPosterUrl(url: string | null | undefined) {
  if (!url || !matchMedia('(width < 37rem)').matches || unavailableMobilePosters.has(url)) return url
  return url.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/w500\//, 'https://image.tmdb.org/t/p/w342/')
}

function useFirstPoster(roundKey: string | number | null, metadata: ProviderMovieMetadata | undefined) {
  const [readyRound, setReadyRound] = useState<string | number | null>(null)
  const original = metadata?.posterUrl
  const url = preferredPosterUrl(original)
  const pending = metadata?.pending === true
  const preparing = roundKey !== null && readyRound !== roundKey && Boolean(url || pending)

  useEffect(() => {
    if (roundKey === null || readyRound === roundKey) return
    const timer = setTimeout(() => setReadyRound(roundKey), 800)
    return () => clearTimeout(timer)
  }, [roundKey, readyRound])

  useEffect(() => {
    if (roundKey === null || readyRound === roundKey) return
    if (!url) {
      if (!pending) setReadyRound(roundKey)
      return
    }
    const image = new Image()
    image.fetchPriority = 'high'
    const done = () => setReadyRound(roundKey)
    image.onload = done
    image.onerror = () => {
      if (original && image.src === url && url !== original) {
        unavailableMobilePosters.add(original)
        image.src = original
      } else done()
    }
    image.src = url
    if (image.complete && image.naturalWidth > 0) done()
    return () => {
      image.onload = image.onerror = null
    }
  }, [roundKey, url, original, pending, readyRound])

  return preparing
}

function useNextPoster(url: string | null | undefined, preparing: boolean) {
  const preferred = preferredPosterUrl(url)
  useEffect(() => {
    if (!url || !preferred || preparing) return
    const image = new Image()
    image.fetchPriority = 'low'
    if (preferred !== url) image.onerror = () => {
      unavailableMobilePosters.add(url)
      image.onerror = null
      image.src = url
    }
    image.src = preferred
    return () => { image.onerror = null }
  }, [url, preferred, preparing])
}

function AssemblyCard({ hidden = false }: { hidden?: boolean }) {
  return <div className="assembly-card" aria-hidden={hidden || undefined}>
    {!hidden && <div className="assembly-status" role="status">
      <span className="assembly-indicator" aria-hidden />
      <p>A szavazólista összeállítása…</p>
    </div>}
  </div>
}

function MovieCard({ movie, metadata }: {
  movie: Movie
  metadata?: ProviderMovieMetadata
}) {
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null)
  const originalPosterUrl = metadata?.posterUrl
  const preferred = preferredPosterUrl(originalPosterUrl)
  const posterUrl = preferred === failedPosterUrl ? originalPosterUrl : preferred
  const showPoster = posterUrl && posterUrl !== failedPosterUrl

  return <article className="movie-card">
    <div className="movie-poster">
      <div className="poster-fallback" data-genre={movie.genres[0]} aria-hidden>
        <span className="poster-year">{movie.year}</span><span>{movie.title}</span>
      </div>
      {showPoster && <img key={posterUrl} src={posterUrl} alt={`${movie.title} filmplakátja`} decoding="async" fetchPriority="high"
        onError={() => {
          if (originalPosterUrl && posterUrl !== originalPosterUrl) unavailableMobilePosters.add(originalPosterUrl)
          setFailedPosterUrl(posterUrl)
        }} />}
    </div>
    <div className="movie-copy">
      <h2 tabIndex={-1}>{movie.title}</h2>
      <MovieMetadata movie={movie} />
      <MovieRating metadata={metadata} showMissing />
      <ResultSynopsis synopsis={movie.synopsis} />
    </div>
  </article>
}

function MovieMetadata({ movie }: { movie: Movie }) {
  const details = [String(movie.year), movie.genres.map(genre => genres[genre]).join(', ')]
  if (typeof movie.duration === 'number' && movie.duration > 0) details.splice(1, 0, `${movie.duration} perc`)
  return <p className="movie-meta">{details.filter(Boolean).join(' · ')}</p>
}

function MovieRating({ metadata, showMissing = false }: { metadata?: ProviderMovieMetadata; showMissing?: boolean }) {
  const rating = metadata?.imdbRating
  if (typeof rating === 'number' && Number.isFinite(rating)) {
    return <p className="movie-rating">IMDb <strong>{ratingFormat.format(rating)}/10</strong></p>
  }
  if (metadata?.pending) return <p className="movie-rating">IMDb-adatok betöltése…</p>
  return showMissing ? <p className="movie-rating">Nincs IMDb-adat</p> : null
}

function ResultSynopsis({ synopsis }: { synopsis: string }) {
  if (!synopsis.trim()) return null
  return <details className="result-synopsis">
    <summary>Miről szól?</summary>
    <p>{synopsis}</p>
  </details>
}

function SoloResults({ session, metadata }: { session: Session; metadata: MovieMetadataById }) {
  const sections = ([['watch', 'Megnéznéd'], ['maybe', 'Talán']] as const)
    .map(([vote, title]) => ({ title, movies: session.movies.filter(movie => session.ballots[movie.id] === vote) }))
  return <>
    <FlowHeader kicker="Egyéni válogatás" title="A te válogatásod" />
    {sections.every(section => !section.movies.length) && <p className="flow-alert">Ebből a válogatásból egyik filmre sem adtál egyértelmű vagy bizonytalan igent. Próbálj ki egy új listát.</p>}
    {sections.filter(section => section.movies.length > 0).map(section =>
      <section className="flow-panel" key={section.title}>
        <h2>{section.title}</h2>
        <ul className="result-list">{section.movies.map(movie =>
          <li key={movie.id}>
            <strong>{movie.title}</strong>
            <MovieMetadata movie={movie} />
            <MovieRating metadata={metadata[movie.id]} />
            <ResultSynopsis synopsis={movie.synopsis} />
          </li>,
        )}</ul>
      </section>,
    )}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
