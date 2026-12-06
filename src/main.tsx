import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type FormEvent, type ReactNode, type SetStateAction, type ToggleEventHandler } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, UserRound, X } from 'lucide-react'
import type { MovieMetadata as ProviderMovieMetadata, MovieMetadataById } from '../shared/movie-metadata'
import type { RoomErrorCode, RoomSnapshot, RoundSnapshot } from '../shared/rooms'
import { genres, type Familiarity, type Genre, type Movie, type Preference } from './movie-types'
import { requestSoloRound, useRoundMetadata } from './movie-api'
import { votes, type RankedMovieResult, type RoundResult, type Vote } from './results'
import {
  closeRoom, createRoom, deleteRoom, forgetRoomToken, getRoom, joinRoom, leaveRoom, readRoomToken,
  removeRoundParticipant, restartRoom, RoomError, setRoomNickname, startRoom, submitRoomPreference, submitRoomVote,
} from './room-api'
import { terminalRoomError, useRoomUpdates, type TerminalRoomError } from './room-updates'
import { beginVoting, loadSession, newSession, saveSession, type PlayMode, type Session } from './session'
import { AppErrorBoundary } from './app-error-boundary'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow-condensed/latin-ext-700.css'
import './styles.css'
import './flow.css'

const genreEntries = Object.entries(genres) as [Genre, string][]
const voteOptions = Object.keys(votes) as Vote[]
const ratingFormat = new Intl.NumberFormat('hu-HU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const operatorName = import.meta.env.VITE_PRIVACY_OPERATOR_NAME?.trim()
const operatorEmail = import.meta.env.VITE_PRIVACY_CONTACT_EMAIL?.trim()
const informationTitles = {
  help: 'Hogyan működik?',
  privacy: 'Adatkezelés',
  sources: 'Filmadatok forrásai',
}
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
  ROOM_CHANGED: 'A szoba állapota megváltozott. Ellenőrizd a frissített adatokat.',
  HOST_ONLY: 'Ezt csak a házigazda teheti meg.',
  NOT_ENOUGH_PARTICIPANTS: 'A kör indításához legalább két résztvevőnek kell megadnia a becenevét.',
  PREFERENCES_LOCKED: 'A választásodat már rögzítettük.',
  PARTICIPANT_REMOVED: 'A házigazda kihagyott ebből a körből.',
  PARTICIPANT_NOT_REMOVABLE: 'Ez a résztvevő már nem hagyható ki a körből.',
  VOTING_NOT_OPEN: 'A szavazás még nem indult el.',
  MOVIE_NOT_IN_ROUND: 'Ez a film nem szerepel ebben a válogatásban.',
  VOTE_OUT_OF_ORDER: 'A szavazás állapota megváltozott. Frissítjük a szobát.',
  VOTE_CONFLICT: 'Erre a filmre már rögzítettünk egy szavazatot.',
  TOKEN_CONFLICT: 'A csatlakozás nem sikerült. Próbáld meg egy másik böngészőből.',
  RATE_LIMITED: 'Túl sok kérés érkezett. Várj egy kicsit, majd próbáld újra.',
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
  const [information, setInformation] = useState<keyof typeof informationTitles | null>(null)
  const voteCount = session ? Object.keys(session.ballots).length : 0
  const pageKey = session ? session.stage + voteCount : 'home'
  const voting = room ? roomVoting : session?.stage === 'voting'

  useEffect(() => saveSession(session), [session])

  useEffect(() => {
    if (!room && !voting) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true })
  }, [pageKey, room, voting])

  function home() {
    if (room) {
      const url = new URL(location.href)
      url.searchParams.delete('room')
      history.replaceState(history.state, '', url)
      setRoom(null)
      setRoomVoting(false)
    } else if (location.search) history.replaceState(null, '', location.pathname)
    setSession(null)
  }

  function continueSolo() {
    home()
    setSession(newSession())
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
        <button className="help-link" aria-haspopup="dialog" onClick={() => setInformation('help')}>
          {informationTitles.help}
        </button>
      </div>
    </header>
    {room ? <RoomFlow key={room.code} {...room} home={home} solo={continueSolo} onVotingChange={setRoomVoting} />
      : session ? <FilmFlow session={session} update={setSession} home={home} />
        : <Home onStart={start} creatingRoom={creatingRoom} error={createError} />}
    <footer className="site-width site-footer">
      <button className="help-link" aria-haspopup="dialog" onClick={() => setInformation('privacy')}>
        {informationTitles.privacy}
      </button>
      <button className="help-link" aria-haspopup="dialog" onClick={() => setInformation('sources')}>
        {informationTitles.sources}
      </button>
    </footer>
    {information && <InformationDialog title={informationTitles[information]} close={() => setInformation(null)}>
      {information === 'help' && <ol>
        <li><strong>Válassz játékmódot, majd nyomd meg a Kezdés gombot.</strong> Társas módban a vendégek meghívóval és becenévvel csatlakoznak. A kört a házigazda indítja.</li>
        <li><strong>Add meg, milyen filmet keresel.</strong> Válassz műfajt és jelöld be, mennyire ismert filmet szeretnél.</li>
        <li><strong>Szavazz a tíz filmre.</strong> A Tovább gombbal mentsd a választásod. Az utolsó filmnél válaszd a Szavazás befejezése gombot. A kör végén látod az eredményt.</li>
      </ol>}
      {information === 'sources' && <>
        <p>A bővített filmkatalógus adatforrása a <a href="https://www.wikidata.org/wiki/Help:Data_access" target="_blank" rel="noreferrer">Wikidata</a>.</p>
        <p>A poszterhivatkozásokat és az IMDb-pontszámokat a <a href="https://reeldb.io/" target="_blank" rel="noreferrer">ReelDB</a> szolgáltatja.</p>
        <p>Egyes filmposzterek a TMDB-től származnak.</p>
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer"><img src="./tmdb-logo.svg" alt="The Movie Database" width="110" /></a>
        <p lang="en">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
        <p>A korábban betöltött IMDb-pontszámok forrása Brian Fritz <a href="https://www.omdbapi.com/" target="_blank" rel="noreferrer">OMDb API-ja</a> is lehet (<a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noreferrer">CC BY-NC 4.0</a>).</p>
      </>}
      {information === 'privacy' && <>
        {operatorName && operatorEmail && <p>A Filmest üzemeltetője {operatorName}. Adatkezelési kérdésekben és az adataiddal kapcsolatos kérésekkel ezen a címen keresheted: <a href={`mailto:${operatorEmail}`}>{operatorEmail}</a>.</p>}
        <p><strong>Egyéni mód.</strong> A szerver megkapja a filmválasztási beállításaidat, az esetleg kizárt filmek azonosítóit és a kérés véletlen azonosítóját. A kiválasztott filmlistát és a kérés azonosítóját 24 óráig őrzi egy esetleges újrapróbáláshoz. Szavazataidat és a játék állását a böngésző az adott lap munkamenetében tárolja.</p>
        <p><strong>Társas mód.</strong> A szerver a szoba működéséhez tárolja a becenevet, a műfaji és ismertségi választásokat, a szavazatokat és a munkamenet-token hashét. A böngésző a visszatéréshez helyben tárolja a saját tokenedet. A létrehozás és a csatlakozás befejezéséig a böngésző külön kérésazonosítót is tárol az újrapróbáláshoz. A kör végén a résztvevők láthatják egymás szavazatait a javasolt filmeknél.</p>
        <p>A szoba 24 óra tétlenség után jár le, a korábbi kör pedig az archiválástól számított 24 óra után. A lejárt rekordokat az alkalmazás futása közben törli a rendszer az aktív adatbázisból.</p>
        <p>A rendszer az IP-címet a kérések korlátozásához átmenetileg memóriában kezeli. A Filmest a hibák típusát, időpontját és HTTP-hibáknál a kérés azonosítóját naplózza a hibák kivizsgálásához.</p>
        <p>Az éles alkalmazást a Render szolgálja ki. A játékadatokat a Supabase adatbázisa tárolja. <a href="https://render.com/privacy" target="_blank" rel="noreferrer">Render adatvédelmi tájékoztatója</a> · <a href="https://supabase.com/privacy" target="_blank" rel="noreferrer">Supabase adatvédelmi tájékoztatója</a></p>
        <p>A külső poszterek betöltésekor a böngésző a ReelDB vagy a TMDB képkiszolgálójához kapcsolódik. A képkiszolgáló láthatja a böngésző IP-címét.</p>
        <p>Az adatkezelés miatt panasszal fordulhatsz az illetékes felügyeleti hatósághoz. Magyarországon ez a <a href="https://www.naih.hu/ugyfelszolgalat-kapcsolat" target="_blank" rel="noreferrer">Nemzeti Adatvédelmi és Információszabadság Hatóság</a>.</p>
      </>}
    </InformationDialog>}
  </>
}

function InformationDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useLayoutEffect(() => dialog.current?.showModal(), [])

  return <dialog ref={dialog} aria-labelledby={titleId} onClose={close}>
    <div className="dialog-heading">
      <h2 id={titleId}>{title}</h2>
      <form method="dialog"><button className="icon-button" aria-label="Bezárás"><X aria-hidden /></button></form>
    </div>
    <div className="information-copy">{children}</div>
  </dialog>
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
      <img className="home-photo" src="./cinema.jpg" alt="Üres moziterem, a vetítő fénye a széksorok fölött" width="1536" height="1024" fetchPriority="high" />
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
  const [selectionFailed, setSelectionFailed] = useState(false)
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
    setSelecting(true)
    setSelectionFailed(false)

    try {
      const previousIds = stage === 'results' ? movies.map(movie => movie.id) : []
      const selection = await requestSoloRound({ genres: preference.genres, familiarity }, request.signal, previousIds)
      if (request.signal.aborted) return
      const next = await beginVoting(session, nextOffset, selection)
      if (!request.signal.aborted) {
        update(current => current === session ? next : current)
      }
    } catch {
      if (!request.signal.aborted) setSelectionFailed(true)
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
    {selectionFailed && <p className="flow-alert" role="alert">Nem sikerült összeállítani a válogatást. Próbáld újra.</p>}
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
      {voteOptions.map(vote => <button key={vote} className="vote-button"
        aria-pressed={selected === vote} disabled={saving} onClick={() => setSelected(vote)}>
        {votes[vote]}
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

type RoomAction = 'nickname' | 'start' | 'restart' | 'preference' | 'removal' | 'vote' | 'close' | 'leave' | 'delete'
type RoomConfirmation = { kind: 'restart' | 'close'; roundId: string } | { kind: 'leave' | 'delete' } |
  { kind: 'removal'; roundId: string; participantId: string; nickname: string }

interface RoomFlowProps {
  code: string
  initialSnapshot?: RoomSnapshot
  home: () => void
  solo: () => void
  onVotingChange: (voting: boolean) => void
}

function RoomFlow({ code, initialSnapshot, home, solo, onVotingChange }: RoomFlowProps) {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(initialSnapshot ?? null)
  const appliedSnapshot = useRef(snapshot)
  const [loadError, setLoadError] = useState('')
  const [terminal, setTerminal] = useState<TerminalRoomError>()
  const [actionError, setActionError] = useState<{
    action: RoomAction; stage: RoomSnapshot['stage']; roundId: string | null; movieId?: string; message: string
  } | null>(null)
  const [needsSync, setNeedsSync] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<RoomAction | null>(null)
  const [confirmation, setConfirmation] = useState<RoomConfirmation | null>(null)
  const [nickname, setNickname] = useState('')
  const [preferenceStep, setPreferenceStep] = useState<'genres' | 'familiarity'>('genres')
  const [selectedGenres, setSelectedGenres] = useState<Genre[]>([])
  const [familiarity, setFamiliarity] = useState<Familiarity | null>(null)
  const actionInFlight = useRef<AbortController | null>(null)
  const main = useRef<HTMLElement>(null)
  const trimmedNickname = nickname.normalize('NFC').trim()
  const nicknameTooLong = Array.from(trimmedNickname).length > 24
  const viewer = snapshot?.viewer
  const token = viewer ? readRoomToken(code) : null
  const host = viewer?.role === 'host'
  const stage = snapshot?.stage
  const round = snapshot?.round
  const roundId = snapshot?.roundId
  const nextMovieId = round?.voting?.nextMovieId
  const hasGuests = snapshot?.participants.some(participant => participant.role === 'guest') ?? false
  const busy = pending !== null || needsSync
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
  const firstMovie = votingInProgress && round?.movies[0]?.id === nextMovieId ? round?.movies[0] : undefined
  const preparingPoster = useFirstPoster(firstMovie ? roundId ?? null : null,
    firstMovie && metadata[firstMovie.id])
  const finalPreference = pending === 'preference' && screen === 'familiarity'
    && round?.participants.every(participant => participant.removed || participant.id === viewer?.id || participant.submitted)
  const assembling = useAssemblyMessage(Boolean(finalPreference) || preparingPoster)
  const upcomingMovie = votingInProgress && round
    ? round.movies[round.movies.findIndex(movie => movie.id === nextMovieId) + 1] : undefined
  useNextPoster(upcomingMovie && metadata[upcomingMovie.id]?.posterUrl, preparingPoster)
  const visibleError = actionError && actionError.stage === stage && actionError.roundId === roundId
    && (actionError.action !== 'preference' || screen === 'familiarity')
    && (actionError.action !== 'vote' || actionError.movieId === nextMovieId) ? actionError.message : null

  const updateSnapshot = useCallback((next: RoomSnapshot) => {
    const current = appliedSnapshot.current
    if (current && (current.revision > next.revision || (current.viewer && !next.viewer))) return
    appliedSnapshot.current = next
    setSnapshot(next)
    setNeedsSync(false)
  }, [])

  const getRevision = useCallback(() => appliedSnapshot.current?.revision ?? -1, [])
  const isSaving = useCallback(() => actionInFlight.current !== null, [])
  const { httpUnavailable, liveUnavailable, refresh, flushChanges } = useRoomUpdates(code, token, Boolean(snapshot) && !terminal, {
    getRevision, isSaving, onSnapshot: updateSnapshot, onTerminal: setTerminal,
  })

  useEffect(() => () => actionInFlight.current?.abort(), [])

  useLayoutEffect(() => {
    setPreferenceStep('genres')
    setSelectedGenres([])
    setFamiliarity(null)
    setConfirmation(null)
    setActionError(null)
  }, [roundId])

  useEffect(() => {
    if (initialSnapshot) return
    const request = new AbortController()
    const savedToken = readRoomToken(code)

    getRoom(code, savedToken, request.signal).catch(error => {
      if (savedToken && error instanceof RoomError && error.code === 'AUTH_REQUIRED') {
        forgetRoomToken(code)
        return getRoom(code, null, request.signal)
      }
      throw error
    }).then(next => {
      if (!request.signal.aborted) updateSnapshot(next)
    }).catch(error => {
      if (request.signal.aborted) return
      const terminal = terminalRoomError(error)
      if (terminal) setTerminal(terminal)
      else setLoadError(roomErrorMessage(error))
    })

    return () => request.abort()
  }, [attempt, code, initialSnapshot, updateSnapshot])

  useEffect(() => {
    if (!votingInProgress) main.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [screen, roundId, votingInProgress, assembling])

  useLayoutEffect(() => onVotingChange(votingInProgress), [onVotingChange, votingInProgress])

  async function runRoomAction(
    action: RoomAction, request: (signal: AbortSignal) => Promise<RoomSnapshot | void>,
    applied: (next: RoomSnapshot) => boolean = () => false, movieId?: string,
  ) {
    if (!snapshot || busy || terminal || actionInFlight.current) return
    const operation = new AbortController()
    const { signal } = operation
    actionInFlight.current = operation
    setPending(action)
    setActionError(null)

    function finishDeparture() {
      forgetRoomToken(code)
      home()
    }

    function handleTerminal(error: TerminalRoomError) {
      if (action === 'leave' || (action === 'delete' && error === 'ROOM_NOT_FOUND')) finishDeparture()
      else setTerminal(error)
    }

    try {
      const next = await request(signal)
      if (signal.aborted) return
      if (next) updateSnapshot(next)
      else finishDeparture()
    } catch (error) {
      if (signal.aborted) return
      let message = roomErrorMessage(error)
      const errorCode = error instanceof RoomError ? error.code : 'SERVICE_UNAVAILABLE'
      if (action === 'preference' && errorCode === 'INVALID_INPUT') {
        message = 'Válassz egy–három műfajt, és add meg, mennyire ismert filmet keresel.'
      }
      const terminal = terminalRoomError(error)
      if (terminal && (terminal !== 'AUTH_REQUIRED' || action !== 'nickname' || viewer)) {
        handleTerminal(terminal)
        return
      }
      if (terminal === 'AUTH_REQUIRED') message = 'A korábbi csatlakozás lejárt. Próbálj meg újra csatlakozni.'
      if (errorCode === 'SERVICE_UNAVAILABLE') {
        try {
          const next = await getRoom(code, readRoomToken(code), signal)
          if (signal.aborted) return
          updateSnapshot(next)
          if (applied(next)) return
          message = 'A változtatás még nem látszik a szobában. Próbáld újra.'
        } catch (readError) {
          if (signal.aborted) return
          const terminal = terminalRoomError(readError)
          if (terminal && (viewer || terminal === 'ROOM_NOT_FOUND')) {
            handleTerminal(terminal)
            return
          }
          if (!terminal) {
            setNeedsSync(true)
            refresh()
            return
          }
        }
      } else if (errorCode === 'ROOM_CHANGED' || errorCode === 'VOTE_CONFLICT' || errorCode === 'VOTE_OUT_OF_ORDER') {
        refresh()
      }
      setActionError({ action, stage: snapshot.stage, roundId: snapshot.roundId, movieId, message })
    } finally {
      actionInFlight.current = null
      if (!signal.aborted) {
        setPending(null)
        flushChanges()
      }
    }
  }

  function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!trimmedNickname || nicknameTooLong) return
    void runRoomAction('nickname', signal => host && token
      ? setRoomNickname(code, token, trimmedNickname, signal)
      : joinRoom(code, trimmedNickname, signal), next => next.viewer?.nickname === trimmedNickname)
  }

  function startRound() {
    if (!snapshot || !host || !viewer.nickname || !token || !hasGuests) return
    void runRoomAction('start', signal => startRoom(code, token, snapshot.revision, signal),
      next => next.roundId !== null && next.roundId !== snapshot.roundId)
  }

  function savePreference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedGenres.length || !familiarity || !token || !roundId || screen !== 'familiarity') return
    void runRoomAction('preference', signal => submitRoomPreference(code, token, roundId, { genres: selectedGenres, familiarity }, signal),
      next => next.roundId === roundId && next.round?.myPreference?.familiarity === familiarity
        && next.round.myPreference.genres.length === selectedGenres.length
        && selectedGenres.every(genre => next.round?.myPreference?.genres.includes(genre)))
  }

  function confirmRoomAction() {
    if (!token || !confirmation || (confirmation.kind !== 'leave' && !host)) return
    if ('roundId' in confirmation && confirmation.roundId !== roundId) return
    setConfirmation(null)
    switch (confirmation.kind) {
      case 'leave':
        void runRoomAction('leave', signal => leaveRoom(code, token, signal))
        break
      case 'delete':
        void runRoomAction('delete', signal => deleteRoom(code, token, signal))
        break
      case 'close':
        void runRoomAction('close', signal => closeRoom(code, token, confirmation.roundId, signal),
          next => next.stage === 'closed' && next.roundId === roundId)
        break
      case 'restart':
        void runRoomAction('restart', signal => restartRoom(code, token, confirmation.roundId, signal),
          next => next.stage === 'lobby')
        break
      case 'removal': {
        const { participantId } = confirmation
        void runRoomAction('removal', signal => removeRoundParticipant(code, token, confirmation.roundId, participantId, signal),
          next => next.roundId === roundId && Boolean(next.round?.participants.find(participant => participant.id === participantId)?.removed))
        break
      }
    }
  }

  function saveVote(vote: Vote) {
    if (screen !== 'movies' || !token || !roundId || !nextMovieId) return
    void runRoomAction('vote', signal => submitRoomVote(code, token, roundId, nextMovieId, vote, signal),
      next => next.roundId === roundId && Boolean(next.round?.voting && next.round.voting.nextMovieId !== nextMovieId), nextMovieId)
  }

  function backToGenres() {
    if (actionError?.action === 'preference') setActionError(null)
    setPreferenceStep('genres')
  }

  if (assembling || preparingPoster) return <main className="site-width flow wide voting" ref={main}>
    <AssemblyCard hidden={!assembling} />
  </main>

  return <main className={`site-width flow${votingInProgress ? ' wide voting' : ''}`} ref={main}>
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
        <button className="button secondary" onClick={() => { setLoadError(''); setAttempt(current => current + 1) }}>Újrapróbálás</button>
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
    {screen === 'movies' && round && <SharedRoundVoting key={roundId} round={round} metadata={metadata} saving={busy} onConfirm={saveVote} />}
    {screen === 'results' && round?.result && <SharedResults result={round.result} metadata={metadata} />}
    {(screen === 'lobby' || screen === 'invite') && snapshot && <>
      <FlowHeader kicker="Társas mód" title="Várószoba">
        {host ? 'Küldd el a meghívót. Minden csatlakozó vendég bekerül a körbe.'
          : viewer ? 'A házigazda indítja majd a kört.' : 'Adj meg egy becenevet a csatlakozáshoz.'}
      </FlowHeader>
      {host && <div className="flow-panel"><RoomInvite url={snapshot.inviteUrl} /></div>}
      {!viewer?.nickname && <form className="flow-panel" onSubmit={saveNickname}>
        <div className="field">
          <label htmlFor="nickname">Beceneved</label>
          <input required id="nickname" autoComplete="nickname" placeholder="Írd be a neved" value={nickname} disabled={busy}
            aria-invalid={nicknameTooLong} aria-describedby={nicknameTooLong ? 'nickname-limit' : undefined}
            onChange={event => setNickname(event.target.value)} />
          {nicknameTooLong && <span id="nickname-limit" className="muted">A becenév legfeljebb 24 karakter lehet.</span>}
        </div>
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
        {snapshot.participants.length > 0 && <ul className="participant-list">
          {snapshot.participants.map(participant => <li key={participant.id}>
            <strong>{participant.nickname}</strong>
            <span className="participant-tag">{participant.role === 'host' ? 'Házigazda' : 'Vendég'}{participant.id === viewer.id ? ' · Te' : ''}</span>
          </li>)}
        </ul>}
        {host && <div className="flow-actions">
          <button className="button primary" disabled={!viewer.nickname || !hasGuests || busy} onClick={startRound}>
            {pending === 'start' ? 'Kör indítása…' : 'Kör indítása'}
          </button>
          {!hasGuests && <span className="muted">A kezdéshez legalább egy vendég csatlakozzon.</span>}
        </div>}
      </section>}
    </>}
    {visibleError && <p className="flow-alert" role="alert">{visibleError}</p>}
    {round && viewer && (screen === 'movies' || screen === 'waiting' || (host && (screen === 'genres' || screen === 'familiarity')))
      && <RoundProgress participants={round.participants} viewerId={viewer.id} busy={busy} voting={stage === 'movies'}
        remove={host && roundId ? participant => setConfirmation({ kind: 'removal', roundId,
          participantId: participant.id, nickname: participant.nickname }) : undefined} />}
    {viewer && token && !terminal && <div className="flow-actions">
      {host && roundId && <button className="button secondary" disabled={busy}
        onClick={() => setConfirmation({ kind: 'restart', roundId })}>
        {pending === 'restart' ? 'Visszatérés…' : screen === 'results' ? 'Új kör' : 'Vissza a várószobába'}
      </button>}
      {host && roundId && (stage === 'genres' || (stage === 'movies' && !round?.result))
        && <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'close', roundId })}>
          {pending === 'close' ? 'Lezárás…' : 'Kör lezárása'}
        </button>}
      {host ? <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'delete' })}>
        {pending === 'delete' ? 'Törlés…' : 'Szoba törlése'}
      </button> : <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'leave' })}>
        {pending === 'leave' ? 'Kilépés…' : 'Kilépés a szobából'}
      </button>}
    </div>}
    {confirmation && (!('roundId' in confirmation) || confirmation.roundId === roundId) && !terminal
      && <ConfirmRoomAction confirmation={confirmation} completed={screen === 'results' || screen === 'closed'}
        cancel={() => setConfirmation(null)} confirm={confirmRoomAction} />}
    {snapshot && !terminal && (needsSync || httpUnavailable || liveUnavailable) && <div className="flow-actions">
      <span className="muted" role="status">{needsSync ? 'Frissítjük a szobát, hogy ellenőrizzük a mentést.'
        : httpUnavailable ? 'A szoba átmenetileg nem érhető el. Újracsatlakozás…'
          : 'A szoba időnként automatikusan frissül.'}</span>
      <button className="button secondary" onClick={refresh}>Frissítés</button>
    </div>}
  </main>
}

function confirmationText(confirmation: RoomConfirmation, completed: boolean) {
  switch (confirmation.kind) {
    case 'close': return ['Lezárod ezt a kört?', 'A közös szavazás véget ér. Később új kört indíthatsz.', 'Kör lezárása']
    case 'delete': return ['Törlöd ezt a szobát?', 'A szoba mindenkinél bezárul, és a meghívó érvényét veszti.', 'Szoba törlése']
    case 'leave': return ['Kilépsz a szobából?', 'A többiek nélküled folytathatják a közös kört.', 'Kilépés']
    case 'removal': return [`${confirmation.nickname} kihagyása?`, 'A vendég a következő körben újra játszhat.', 'Kihagyás']
    case 'restart': return ['Vissza a várószobába?', completed
      ? 'Az új kört ugyanazzal a meghívóval indíthatjátok.'
      : 'Ez a kör véget ér. Az új kört ugyanazzal a meghívóval indíthatjátok.', 'Vissza a várószobába']
  }
}

function ConfirmRoomAction({ confirmation, completed, cancel, confirm }: {
  confirmation: RoomConfirmation; completed: boolean; cancel: () => void; confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [title, description, action] = confirmationText(confirmation, completed)

  useLayoutEffect(() => dialog.current?.showModal(), [])

  return <dialog ref={dialog} aria-labelledby={titleId} onCancel={cancel}>
    <div className="dialog-heading"><h2 id={titleId}>{title}</h2></div>
    <p>{description}</p>
    <div className="flow-actions">
      <button className="button secondary" autoFocus onClick={cancel}>Mégse</button>
      <button className="button primary" onClick={confirm}>{action}</button>
    </div>
  </dialog>
}

function SavedPreference({ preference }: { preference: Preference }) {
  return <p className="muted"><strong>Rögzített választásod</strong> · {preference.genres.map(genre => genres[genre]).join(', ')} · {familiarityLabels[preference.familiarity]}</p>
}

interface RoundProgressProps {
  participants: RoundSnapshot['participants']
  viewerId: string
  busy: boolean
  voting: boolean
  remove?: (participant: RoundSnapshot['participants'][number]) => void
}

function RoundProgress({ participants, viewerId, busy, voting, remove }: RoundProgressProps) {
  const active = participants.filter(participant => !participant.removed)
  const finished = (participant: RoundSnapshot['participants'][number]) => voting ? participant.voteCompleted : participant.submitted
  const submitted = active.filter(finished).length

  return <section className="flow-panel round-progress" aria-labelledby="round-participants-title">
    <div className="lobby-heading">
      <h2 id="round-participants-title">Résztvevők</h2>
      <span className="muted" role="status">{submitted} / {active.length} {voting ? 'résztvevő végzett a szavazással' : 'válasz beérkezett'}</span>
    </div>
    <ul className="participant-list">
      {participants.map(participant => {
        const self = participant.id === viewerId
        const status = participant.removed ? 'Kihagyva' : voting
          ? finished(participant) ? 'Végzett' : 'Még szavaz'
          : finished(participant) ? 'Beküldve' : 'Még választ'
        return <li key={participant.id}>
          <strong>{participant.nickname}</strong>
          <div className="participant-actions">
            <span className="participant-tag">{status}{self ? ' · Te' : ''}</span>
            {remove && active.length > 2 && !self && (!voting || !finished(participant)) && !participant.removed
              && <button className="button secondary" disabled={busy} aria-label={`${participant.nickname} kihagyása a körből`}
                onClick={() => remove(participant)}>Kihagyás</button>}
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
    description: 'Egyik filmre sem érkezett „Megnézném” vagy „Talán” szavazat.',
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
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        setCopyStatus('Link másolva.')
        return
      }
    } catch { /* Try the selection-based copy next. */ }

    const input = inviteInput.current
    if (!input) return
    const previousFocus = document.activeElement
    input.focus({ preventScroll: true })
    input.setSelectionRange(0, input.value.length)

    let copied = false
    try { copied = document.execCommand('copy') } catch { /* Leave the link selected for manual copying. */ }
    if (copied) {
      input.setSelectionRange(0, 0)
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true })
    }
    setCopyStatus(copied ? 'Link másolva.' : 'A linket kijelöltük. Innen kézzel másolhatod.')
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
    preconnectPoster(url)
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
    preconnectPoster(preferred)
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
  const title = useRef<HTMLHeadingElement>(null)
  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null)
  const originalPosterUrl = metadata?.posterUrl
  const preferred = preferredPosterUrl(originalPosterUrl)
  const posterUrl = preferred === failedPosterUrl ? originalPosterUrl : preferred
  const showPoster = posterUrl && posterUrl !== failedPosterUrl

  useLayoutEffect(() => {
    const heading = title.current
    if (!heading) return
    if (matchMedia('(width < 37rem)').matches) {
      heading.closest('main')?.querySelector('.progress')?.scrollIntoView({ block: 'start', behavior: 'instant' })
    }
    heading.focus({ preventScroll: true })
  }, [])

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
      <h2 ref={title} tabIndex={-1}>{movie.title}</h2>
      <MovieMetadata movie={movie} />
      <MovieRating metadata={metadata} showMissing />
      <ResultSynopsis synopsis={movie.synopsis} onToggle={({ currentTarget: details }) => {
        const copy = details.parentElement
        if (!details.open || !copy || !matchMedia('(min-width: 37rem)').matches) return

        const bounds = details.getBoundingClientRect()
        const viewport = copy.getBoundingClientRect()
        const overflow = Math.min(bounds.bottom - viewport.bottom, bounds.top - viewport.top)
        if (overflow > 0) copy.scrollTop += overflow
      }} />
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

function ResultSynopsis({ synopsis, onToggle }: { synopsis: string; onToggle?: ToggleEventHandler<HTMLDetailsElement> }) {
  if (!synopsis.trim()) return null
  return <details className="result-synopsis" onToggle={onToggle}>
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

createRoot(document.getElementById('root')!).render(<AppErrorBoundary><App /></AppErrorBoundary>)
