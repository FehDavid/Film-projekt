import { createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type Dispatch, type FormEvent, type ReactNode, type SetStateAction } from 'react'
import { createRoot } from 'react-dom/client'
import { movieEntries, movieEntry } from '../shared/movie-id'
import { ArrowLeft, Check, ChevronDown, ChevronUp, Clock3, Copy, MinusCircle, Plus, UserRound, X } from 'lucide-react'
import type { MovieMetadata as ProviderMovieMetadata, MovieMetadataById } from '../shared/movie-metadata'
import type { RoomErrorCode, RoomParticipant, RoomSnapshot, RoundSnapshot } from '../shared/rooms'
import { genres, type Familiarity, type Genre, type Movie, type Preference } from './movie-types'
import { requestSoloRound, useRoundMetadata } from './movie-api'
import { getResults, orderForDisplay, votes, type RankedMovieResult, type RoundResult, type Vote } from './results'
import {
  closeRoom, createRoom, deleteRoom, forgetRoomToken, getRoom, joinRoom, joinRoomByCode, leaveRoom, loadRoomInvite, readRoomToken,
  removeLobbyParticipant, removeRoundParticipant, restartRoom, RoomError, setRoomNickname, startRoom, submitRoomPreference, submitRoomVote,
} from './room-api'
import { terminalRoomError, useRoomUpdates, type TerminalRoomError } from './room-updates'
import { reconcileRoomSnapshot } from './room-snapshot'
import { beginVoting, loadSession, newSession, recentSoloMovieIds, saveSession, type PlayMode, type Session } from './session'
import { AppErrorBoundary } from './app-error-boundary'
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
  NOT_ENOUGH_MOVIES: 'Most nincs tíz választható film teljes adatlappal. Próbáld újra később.',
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
  const [mode, setMode] = useState<PlayMode | 'join' | null>(null)
  const [createError, setCreateError] = useState('')
  const [roomVoting, setRoomVoting] = useState(false)
  const helpDialog = useRef<HTMLDialogElement>(null)
  const helpTitleId = useId()
  const voteCount = session ? Object.keys(session.ballots).length : 0
  const pageKey = session ? session.stage + voteCount : mode === 'join' ? 'join' : 'home'
  const voting = room ? roomVoting : session?.stage === 'voting'

  useEffect(() => saveSession(session), [session])

  useEffect(() => {
    if (!room && !voting) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true })
  }, [pageKey, room, voting])

  function home() {
    setMode(null)
    setCreateError('')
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

  function enterRoom(initialSnapshot: RoomSnapshot) {
    const url = new URL(location.href)
    url.searchParams.set('room', initialSnapshot.code)
    history.replaceState(history.state, '', url)
    setMode(null)
    setRoom({ code: initialSnapshot.code, initialSnapshot })
  }

  async function start(mode: PlayMode) {
    setCreateError('')
    if (mode === 'solo') {
      setSession(newSession())
      return
    }

    setCreatingRoom(true)
    try {
      enterRoom(await createRoom())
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
        <button className="help-link" aria-haspopup="dialog" onClick={() => helpDialog.current?.showModal()}>
          Hogyan működik?
        </button>
      </div>
    </header>
    {room ? <RoomFlow key={room.code} {...room} home={home} solo={continueSolo} onVotingChange={setRoomVoting} />
      : session ? <FilmFlow session={session} update={setSession} home={home} />
        : mode === 'join' ? <CodeJoin back={() => setMode('group')} enterRoom={enterRoom} />
          : <Home selectedMode={mode} choose={next => { setMode(next); setCreateError('') }}
            onStart={start} creatingRoom={creatingRoom} error={createError} />}
    <dialog ref={helpDialog} aria-labelledby={helpTitleId}>
      <div className="dialog-heading">
        <h2 id={helpTitleId}>Hogyan működik?</h2>
        <form method="dialog"><button className="icon-button" aria-label="Bezárás"><X aria-hidden /></button></form>
      </div>
      <ol>
        <li><strong>Válassz játékmódot.</strong> Egyedül nyomd meg a Kezdés gombot. Társaságban hozz létre szobát, majd oszd meg a négybetűs kódot vagy a meghívólinket. Vendégként nyisd meg a linket, vagy válaszd a Csatlakozás kóddal gombot, és add meg a kódot meg a beceneved. A kört a házigazda indítja.</li>
        <li><strong>Add meg, milyen filmet keresel.</strong> Válassz legfeljebb három műfajt. A szavazatod egyenlően oszlik meg köztük. A tíz helyet a szavazatok arányában osztjuk el. Egy több műfajú film is csak egy helyet foglal. Az ismert és a kevésbé ismert filmek arányát külön számoljuk. A „Jöhet mindkettő” fele-fele arányban számít.</li>
        <li><strong>Szavazz a tíz filmre.</strong> A Tovább gombbal mentsd a választásod. Az utolsó filmnél válaszd a Szavazás befejezése gombot. A kör végén látod az eredményt.</li>
      </ol>
    </dialog>
  </>
}

function PressButton({ className = '', ...props }: ComponentPropsWithoutRef<'button'>) {
  // Touch browsers may defer :active until the tap has already ended.
  const [touching, setTouching] = useState(false)
  return <button type="button" className={`button primary press-feedback ${className}`}
    data-touching={touching || undefined}
    onPointerDown={event => {
      if (event.pointerType === 'touch' && event.isPrimary) setTouching(true)
    }}
    onPointerUp={() => setTouching(false)}
    onPointerCancel={() => setTouching(false)}
    {...props} />
}

interface SelectionButtonProps {
  className: string
  pressed: boolean
  disabled?: boolean
  onChoose: () => void
  children: ReactNode
}

function SelectionButton({ className, pressed, disabled, onChoose, children }: SelectionButtonProps) {
  // A restored selection is already pressed when the button mounts.
  const [activated, setActivated] = useState(false)
  return <button type="button" className={className} aria-pressed={pressed} disabled={disabled}
    data-pulse={activated && pressed || undefined} onClick={() => {
      setActivated(true)
      onChoose()
    }}>
    {children}
  </button>
}

// A return to Home in the same document should not replay the opening.
let cinemaShown = false

function Home({ selectedMode, choose, onStart, creatingRoom, error }: {
  selectedMode: PlayMode | null
  choose: (mode: PlayMode | 'join') => void
  onStart: (mode: PlayMode) => void
  creatingRoom: boolean
  error: string
}) {
  const [photo, setPhoto] = useState<'loading' | 'reveal' | 'ready' | 'failed'>('loading')

  function showCinema() {
    setPhoto(cinemaShown ? 'ready' : 'reveal')
    cinemaShown = true
  }

  return <main className="site-width home">
    <div className="home-copy">
      <h1 tabIndex={-1}>Kivel filmezel<br /><em>ma este?</em></h1>
      <p>Válaszd ki, milyen filmhez van kedved ma este.</p>
      <div className="mode-grid" role="group" aria-label="Játékmód választása">
        <SelectionButton className="mode-card" pressed={selectedMode === 'solo'} disabled={creatingRoom} onChoose={() => choose('solo')}>
          <span className="mode-people" aria-hidden="true"><UserRound size={40} /></span>
          <strong>Egyedül filmezek</strong><span className="mode-count">1 néző</span>
        </SelectionButton>
        <SelectionButton className="mode-card" pressed={selectedMode === 'group'} disabled={creatingRoom} onChoose={() => choose('group')}>
          <span className="mode-people" aria-hidden="true"><UserRound size={34} /><UserRound size={40} /><UserRound size={34} /></span>
          <strong>Társasággal filmezünk</strong><span className="mode-count">2–10 néző</span>
        </SelectionButton>
      </div>
      <div className={`home-start-slot${selectedMode === 'group' ? ' group-actions' : ''}`}>
        {selectedMode === 'group' ? <>
          <PressButton className="home-start" disabled={creatingRoom} onClick={() => onStart('group')}>
            <Plus size={18} aria-hidden /> {creatingRoom ? 'Szoba létrehozása…' : 'Szoba létrehozása'}
          </PressButton>
          <button className="button secondary" disabled={creatingRoom} onClick={() => choose('join')}>Csatlakozás kóddal</button>
        </> : <PressButton className="home-start" disabled={!selectedMode} onClick={() => onStart('solo')}>Kezdés</PressButton>}
      </div>
      {selectedMode === 'group' && error && <p className="flow-alert" role="alert">{error}</p>}
    </div>
    <div className={`home-visual${photo === 'reveal' ? ' cinema-reveal' : ''}`}>
      {photo !== 'failed' && <img className="home-photo" src="./cinema.jpg" alt="Üres moziterem, a vetítő fénye a széksorok fölött"
        width="1536" height="1024" fetchPriority="high" data-loading={photo === 'loading' || undefined}
        onLoad={showCinema} onError={() => setPhoto('failed')} />}
    </div>
  </main>
}

function NicknameField({ value, update, busy, tooLong }: {
  value: string; update: (value: string) => void; busy: boolean; tooLong: boolean
}) {
  return <div className="field">
    <label htmlFor="nickname">Beceneved</label>
    <input required id="nickname" autoComplete="nickname" placeholder="Írd be a neved" value={value} disabled={busy}
      aria-invalid={tooLong} aria-describedby={tooLong ? 'nickname-limit' : undefined}
      onChange={event => update(event.target.value)} />
    {tooLong && <span id="nickname-limit" className="muted">A becenév legfeljebb 24 karakter lehet.</span>}
  </div>
}

const joinErrors: Partial<Record<RoomErrorCode, string>> = {
  ROOM_NOT_FOUND: 'Nem található ilyen szoba. Ellenőrizd a kódot.',
  ROOM_FULL: 'A szoba megtelt.',
  ROOM_STARTED: 'A játék már elkezdődött.',
  RATE_LIMITED: 'Túl sok próbálkozás. Próbáld újra egy perc múlva.',
  INVALID_INPUT: roomErrors.INVALID_INPUT,
}

function CodeJoin({ back, enterRoom }: { back: () => void; enterRoom: (room: RoomSnapshot) => void }) {
  const [code, setCode] = useState('')
  const [active, setActive] = useState(0)
  const [nickname, setNickname] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  const name = nickname.normalize('NFC').trim()
  const tooLong = Array.from(name).length > 24
  const valid = code.length === 4 && name.length > 0 && !tooLong
  useEffect(() => () => pending.current?.abort(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const snapshot = await joinRoomByCode(code, name, controller.signal)
      if (!controller.signal.aborted) enterRoom(snapshot)
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError((reason instanceof RoomError && joinErrors[reason.code]) || 'Nem sikerült csatlakozni. Próbáld újra.')
      }
    } finally {
      pending.current = null
      setBusy(false)
    }
  }

  return <main className="site-width flow code-join">
    <button className="flow-back" disabled={busy} onClick={back}><ArrowLeft size={17} aria-hidden /> Vissza</button>
    <FlowHeader kicker="Társas mód" title="Csatlakozás">Add meg a házigazdától kapott négybetűs szobakódot.</FlowHeader>
    <form className="flow-panel" onSubmit={submit}>
      <div className="field">
        <label htmlFor="join-code">Szobakód</label>
        <div className="code-boxes">
          {[0, 1, 2, 3].map(index => <span key={index} aria-hidden data-active={active === index || undefined} />)}
          <input id="join-code" required autoComplete="off" autoCapitalize="characters" spellCheck={false}
            autoCorrect="off" value={code} disabled={busy} pattern="[A-Z]{4}"
            onSelect={event => setActive(Math.min(3, event.currentTarget.selectionStart ?? 0))}
            onChange={event => {
              const value = event.target.value.replace(/\s/g, '')
              if (!/^[a-zA-Z]{0,4}$/.test(value)) {
                setError('A szobakód négy betűből állhat (A–Z).')
                return
              }
              setCode(value.toUpperCase())
              setActive(Math.min(3, value.length))
              setError('')
            }} />
        </div>
      </div>
      <NicknameField value={nickname} update={value => { setNickname(value); setError('') }} busy={busy} tooLong={tooLong} />
      <PressButton type="submit" className="next-action" disabled={!valid || busy}>
        {busy ? 'Csatlakozás…' : 'Csatlakozás'}
      </PressButton>
      {error && <p className="flow-alert" role="alert">{error}</p>}
    </form>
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
      const next = await beginVoting(session, nextOffset, selection)
      if (!request.signal.aborted) {
        setIntroOffset(nextOffset)
        update(current => current === session ? next : current)
      }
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
      {voting && movies[currentIndex] && <>
        <FlowHeader title="Szavazz a filmekre" />
        <Progress value={currentIndex + 1} total={movies.length} label="film" context="Egyéni válogatás" />
        <MovieCard key={movies[currentIndex].id} movie={movies[currentIndex]} metadata={movieEntry(metadata, movies[currentIndex].id)}
          opening={currentIndex === 0 && offset === introOffset} posterFailed={posterFailed} />
        <VoteControls key={`vote-${movies[currentIndex].id}`} onConfirm={castVote} last={currentIndex === movies.length - 1} />
        {expanded && currentIndex === 0 && <p className="flow-alert">Kibővítettük a válogatást, hogy tíz különböző filmből választhass.</p>}
      </>}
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
        return <SelectionButton key={genre} className="choice-button" pressed={pressed}
          disabled={!pressed && selected.length === 3} onChoose={() => toggleGenre(genre)}>
          {pressed && <Check size={16} aria-hidden="true" />}
          <span>{label}</span>
        </SelectionButton>
      })}
    </div>
    <div className="flow-actions">
      <span className="muted genre-count" aria-live="polite" aria-atomic="true">
        {selected.length} / 3 kiválasztva
        <small aria-hidden={selected.length < 3}>Cseréhez vonj vissza egyet.</small>
      </span>
      <PressButton className="next-action" disabled={!selected.length} onClick={next}>Tovább</PressButton>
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
          <SelectionButton key={value} className="familiarity-option" pressed={selected === value}
            disabled={disabled} onChoose={() => update(value)}>
            <span>{label}</span>
          </SelectionButton>,
        )}
      </div>
      <div className="flow-actions"><button className="button primary" disabled={!selected || disabled}>{submitLabel}</button></div>
    </form>
  </>
}

function VoteControls({ onConfirm, last, saving = false }: { onConfirm: (vote: Vote) => void; last: boolean; saving?: boolean }) {
  const [selected, setSelected] = useState<Vote | null>(null)
  const touchedGap = useRef(false)

  return <>
    <div className="vote-grid" role="group" aria-label="Szavazat"
      onPointerDown={event => {
        // Mobile browsers may retarget a tap in the gap to the nearest button.
        if (event.isPrimary) touchedGap.current = event.pointerType === 'touch'
          && document.elementFromPoint(event.clientX, event.clientY) === event.currentTarget
      }}
      onPointerCancel={() => { touchedGap.current = false }}
      onClickCapture={event => {
        if (touchedGap.current && event.detail > 0) event.stopPropagation()
        touchedGap.current = false
      }}>
      {voteOptions.map(vote => <SelectionButton key={vote} className="vote-button"
        pressed={selected === vote} disabled={saving} onChoose={() => setSelected(vote)}>
        {votes[vote]}
      </SelectionButton>)}
    </div>
    <div className="vote-actions">
      <PressButton className="vote-next next-action" disabled={!selected || saving}
        onClick={event => { if (selected && event.detail <= 1) onConfirm(selected) }}>
        {saving ? 'Mentés…' : last ? 'Szavazás befejezése' : 'Tovább'}
      </PressButton>
    </div>
  </>
}

type RoomAction = 'nickname' | 'start' | 'restart' | 'preference' | 'removal' | 'lobbyRemoval' | 'vote' | 'close' | 'leave' | 'delete'
type RoomConfirmation = { kind: 'restart' | 'close'; roundId: string } | { kind: 'leave' | 'delete' } |
  { kind: 'lobbyRemoval'; revision: number; participantId: string; nickname: string } |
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
  const [introRoundId, setIntroRoundId] = useState(initialSnapshot?.stage === 'genres' ? initialSnapshot.roundId : null)
  const [resultRoundId, setResultRoundId] = useState<string | null>(null)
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
  const currentIndex = round?.movies.findIndex(movie => movie.id === nextMovieId) ?? -1
  const { preparingPoster, posterFailed } = useVotingPosters(votingInProgress ? roundId ?? null : null,
    round?.movies ?? [], currentIndex, metadata)
  const finalPreference = pending === 'preference' && screen === 'familiarity'
    && round?.participants.every(participant => participant.removed || participant.id === viewer?.id || participant.submitted)
  const assembling = useAssemblyMessage(Boolean(finalPreference) || preparingPoster)
  const visibleError = actionError && actionError.stage === stage && actionError.roundId === roundId
    && (actionError.action !== 'preference' || screen === 'familiarity')
    && (actionError.action !== 'vote' || actionError.movieId === nextMovieId) ? actionError.message : null

  const updateSnapshot = useCallback((incoming: RoomSnapshot, source: 'live' | 'restore' = 'restore') => {
    const current = appliedSnapshot.current
    const next = reconcileRoomSnapshot(current, incoming)
    if (!next) return
    setNeedsSync(false)
    if (next === current) return
    // A first snapshot already in voting is a resumed round.
    if (next.stage === 'genres') setIntroRoundId(next.roundId)
    if (current?.roundId !== next.roundId) setResultRoundId(null)
    else if (source === 'live' && current.round?.voting && !current.round.result && next.round?.result) {
      setResultRoundId(next.roundId)
    }
    appliedSnapshot.current = next
    setSnapshot(next)
    setConfirmation(current => current?.kind === 'lobbyRemoval'
      && !next.participants.some(person => person.id === current.participantId) ? null : current)
  }, [])

  const confirmLobbyRemoval = useCallback((participant: RoomParticipant) => {
    const room = appliedSnapshot.current
    if (room) setConfirmation({ kind: 'lobbyRemoval', revision: room.revision,
      participantId: participant.id, nickname: participant.nickname })
  }, [])
  const confirmRoundRemoval = useCallback((participant: RoomParticipant) => {
    if (roundId) setConfirmation({ kind: 'removal', roundId, participantId: participant.id, nickname: participant.nickname })
  }, [roundId])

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
    loadRoomInvite(code, request.signal).then(next => {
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
      if (next) updateSnapshot(next, 'live')
      else finishDeparture()
    } catch (error) {
      if (signal.aborted) return
      let message = roomErrorMessage(error)
      const errorCode = error instanceof RoomError ? error.code : 'SERVICE_UNAVAILABLE'
      if (action === 'preference' && errorCode === 'INVALID_INPUT') {
        message = 'Válassz egy–három műfajt, és add meg, mennyire ismert filmet keresel.'
      }
      if (action === 'lobbyRemoval' && errorCode === 'PARTICIPANT_NOT_REMOVABLE') {
        message = 'Ez a vendég már nincs a várószobában.'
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
      case 'lobbyRemoval': {
        const { participantId, revision } = confirmation
        void runRoomAction('lobbyRemoval', signal => removeLobbyParticipant(code, token, revision, participantId, signal),
          next => !next.participants.some(participant => participant.id === participantId))
        break
      }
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
    <RoundPosters key={roundId}>
      {screen === 'movies' && round && <SharedRoundVoting key={roundId} round={round} metadata={metadata}
        opening={Boolean(roundId && roundId === introRoundId)} currentIndex={currentIndex} posterFailed={posterFailed}
        saving={busy} onConfirm={saveVote} />}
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
    {viewer && token && !terminal && host && roundId && <div className="flow-actions">
      <button className="button secondary" disabled={busy}
        onClick={() => setConfirmation({ kind: 'restart', roundId })}>
        {pending === 'restart' ? 'Visszatérés…' : screen === 'results' ? 'Új kör' : 'Vissza a várószobába'}
      </button>
      {(stage === 'genres' || (stage === 'movies' && !round?.result))
        && <button className="button secondary" disabled={busy} onClick={() => setConfirmation({ kind: 'close', roundId })}>
          {pending === 'close' ? 'Lezárás…' : 'Kör lezárása'}
        </button>}
    </div>}
    {viewer && token && !terminal && <div className={host ? 'room-delete' : 'flow-actions'}>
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

const LobbyList = memo(function LobbyList({ participants, viewerId, host, busy, remove }: {
  participants: RoomParticipant[]; viewerId: string; host: boolean; busy: boolean
  remove: (participant: RoomParticipant) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  const [previous, setPrevious] = useState(participants)
  const currentIds = new Set(participants.map(person => person.id))
  const rows = [...participants]
  previous.forEach((person, index) => {
    if (!currentIds.has(person.id)) rows.splice(index, 0, person)
  })

  useLayoutEffect(() => {
    if (previous === participants) return
    // Resolve starting styles before clearing the arrival markers.
    const transitions = list.current?.getAnimations({ subtree: true }).filter(animation =>
      animation.effect instanceof KeyframeEffect && animation.effect.target?.matches('li[inert]')) ?? []
    if (!transitions.length) {
      setPrevious(participants)
      return
    }

    // Keep exiting rows in place across overlapping server updates.
    setPrevious(rows)
    let current = true
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (current) setPrevious(participants)
    })
    return () => { current = false }
  }, [participants])

  return <ul ref={list} className="participant-list lobby-list">
    {rows.map(person => {
      const leaving = !currentIds.has(person.id)
      const arriving = !previous.some(other => other.id === person.id)
      return <li key={person.id} inert={leaving} className={arriving ? 'arriving' : undefined}>
        <div className="lobby-clip">
          <div className="lobby-person">
            <strong>{person.nickname}</strong>
            <div className="participant-actions">
              <span className="participant-tag">{person.role === 'host' ? 'Házigazda' : 'Vendég'}{person.id === viewerId ? ' · Te' : ''}</span>
              {host && person.role === 'guest' &&
                <button className="button secondary" disabled={busy || leaving} aria-label={`${person.nickname} eltávolítása a szobából`}
                  onClick={() => remove(person)}>Eltávolítás</button>}
            </div>
          </div>
        </div>
      </li>
    })}
  </ul>
})

function confirmationText(confirmation: RoomConfirmation, completed: boolean) {
  switch (confirmation.kind) {
    case 'close': return ['Lezárod ezt a kört?', 'A közös szavazás véget ér. Később új kört indíthatsz.', 'Kör lezárása']
    case 'delete': return ['Törlöd ezt a szobát?', 'A szoba mindenkinél bezárul, és a meghívó érvényét veszti.', 'Szoba törlése']
    case 'leave': return ['Kilépsz a szobából?', 'A többiek nélküled folytathatják a közös kört.', 'Kilépés']
    case 'lobbyRemoval': return [`${confirmation.nickname} eltávolítása a szobából?`,
      'A helye felszabadul. A meghívóval később újra csatlakozhat.', 'Eltávolítás']
    case 'removal': return [`${confirmation.nickname} kihagyása?`, 'A vendég a következő körben újra játszhat.', 'Kihagyás']
    case 'restart': return ['Vissza a várószobába?', completed
      ? 'Az új kört ugyanazzal a meghívóval indíthatjátok.'
      : 'Ez a kör véget ér. Az új kört ugyanazzal a meghívóval indíthatjátok.', 'Vissza a várószobába']
  }
}

function ConfirmRoomAction({ confirmation, completed, cancel, confirm }: {
  confirmation: RoomConfirmation | null; completed: boolean; cancel: () => void; confirm: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [last, setLast] = useState(confirmation)

  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    if (confirmation) {
      setLast(confirmation)
      element.showModal()
      return
    }

    // Native close restores focus immediately. Only the fading content remains.
    element.close()
    let current = true
    void Promise.allSettled(element.getAnimations().map(animation => animation.finished)).then(() => {
      if (current) setLast(null)
    })
    return () => { current = false }
  }, [confirmation])

  const visible = confirmation ?? last
  if (!visible) return null
  const [title, description, action] = confirmationText(visible, completed)
  return <dialog className="room-confirmation" ref={dialog} aria-labelledby={titleId} onCancel={cancel} inert={!confirmation}>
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

function StateIcon({ children }: { children: ReactNode }) {
  return <span className="state-icon" aria-hidden="true">{children}</span>
}

interface RoundProgressProps {
  participants: RoundSnapshot['participants']
  viewerId: string
  busy: boolean
  voting: boolean
  remove?: (participant: RoundSnapshot['participants'][number]) => void
}

const RoundProgress = memo(function RoundProgress({ participants, viewerId, busy, voting, remove }: RoundProgressProps) {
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
        const done = !participant.removed && finished(participant)
        const status = participant.removed ? 'Kihagyva' : voting
          ? done ? 'Végzett' : 'Még szavaz'
          : done ? 'Beküldve' : 'Még választ'
        return <li key={participant.id}>
          <strong>{participant.nickname}</strong>
          <div className="participant-actions">
            <span className="participant-tag">
              <StateIcon>
                <Clock3 data-active={!participant.removed && !done} />
                <Check data-active={done} />
                <MinusCircle data-active={participant.removed} />
              </StateIcon>
              <span>{status}</span>{self && ' · Te'}
            </span>
            {remove && active.length > 2 && !self && (!voting || !finished(participant)) && !participant.removed
              && <button className="button secondary" disabled={busy} aria-label={`${participant.nickname} kihagyása a körből`}
                onClick={() => remove(participant)}>Kihagyás</button>}
          </div>
        </li>
      })}
    </ul>
  </section>
})

interface SharedRoundVotingProps {
  currentIndex: number
  opening: boolean
  posterFailed: boolean
  round: RoundSnapshot
  metadata: MovieMetadataById
  saving: boolean
  onConfirm: (vote: Vote) => void
}

function SharedRoundVoting({ round, metadata, currentIndex, opening, posterFailed, saving, onConfirm }: SharedRoundVotingProps) {
  const { movies, voting } = round
  const movie = movies[currentIndex]
  if (movie) return <>
    <FlowHeader title="Szavazz a filmekre" />
    <Progress value={currentIndex + 1} total={movies.length} label="film" context="Közös válogatás" />
    <MovieCard key={movie.id} movie={movie} metadata={movieEntry(metadata, movie.id)}
      opening={opening && currentIndex === 0} posterFailed={posterFailed} />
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

function SharedResults({ result, metadata, fresh }: ResultsProps & { result: RoundResult }) {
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

function SoloResults({ session, metadata, fresh }: ResultsProps & { session: Session }) {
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
      <MovieRating metadata={metadata} showMissing />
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

function RoomInvite({ value, code = false }: { value: string; code?: boolean }) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle')
  const inviteInput = useRef<HTMLInputElement>(null)
  const copyButton = useRef<HTMLButtonElement>(null)
  const id = code ? 'invite-code' : 'invite'

  async function copyInvite(button: HTMLButtonElement) {
    if (copyStatus === 'copying') return
    setCopyStatus('copying')
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value)
        setCopyStatus('copied')
        return
      }
    } catch {
      // Some browsers still support copying the selected text after writeText fails.
    }

    const input = inviteInput.current
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
    input.setSelectionRange(0, input.value.length)
    try {
      if (document.execCommand('copy')) {
        input.setSelectionRange(0, 0)
        button.focus({ preventScroll: true })
        setCopyStatus('copied')
        return
      }
    } catch {
      // Leave the link selected for manual copying if both methods are blocked.
    }
    setCopyStatus('manual')
  }

  return <div className={code ? 'field room-code' : 'field'}>
    <label htmlFor={id}>{code ? 'Szobakód' : 'Meghívó link'}</label>
    <div className="invite-row">
      <input ref={inviteInput} readOnly id={id} value={value}
        onClick={code && copyStatus !== 'manual' ? () => copyButton.current?.click() : undefined} />
      <button ref={copyButton} type="button" className="button secondary" aria-disabled={copyStatus === 'copying'}
        data-pulse={copyStatus === 'copied' || undefined} onClick={event => void copyInvite(event.currentTarget)}>
        <StateIcon>
          <Copy data-active={copyStatus !== 'copied'} />
          <Check data-active={copyStatus === 'copied'} />
        </StateIcon>
        {code ? 'Kód másolása' : 'Link másolása'}
      </button>
    </div>
    <span className="muted invite-status" role="status">
      {copyStatus === 'copied' && (code ? 'Kód másolva.' : 'Link másolva.')}
      {copyStatus === 'manual' && (code ? 'A kódot kijelöltük. Innen kézzel másolhatod.' : 'A linket kijelöltük. Innen kézzel másolhatod.')}
    </span>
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

// Each round remembers the poster variant shown during voting, including after rotation.
const PosterSources = createContext<Map<string, string | null> | null>(null)

function RoundPosters({ children }: { children: ReactNode }) {
  const sources = useRef(new Map<string, string | null>())
  return <PosterSources value={sources.current}>{children}</PosterSources>
}

function usePoster(original: string | null | undefined, unavailable = false) {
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

function useVotingPosters(roundKey: string | number | null, movies: Movie[], index: number, metadata: MovieMetadataById) {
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

// Keep the same first child of <main> while the next screen becomes interactive.
function AssemblyCard({ visible = false, hidden = false }: { visible?: boolean; hidden?: boolean }) {
  return <div className="assembly-card" hidden={hidden} aria-hidden={!visible}>
    <div className="assembly-status" role="status">
      <span className="assembly-indicator" aria-hidden />
      <p>A szavazólista összeállítása…</p>
    </div>
  </div>
}

function PosterFrame({ movie, url, onError, result = false }: {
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

function MovieCard({ movie, metadata, opening, posterFailed }: {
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

function ExpandableDetails({ className, label, ariaLabel, children }: {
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

function ResultSynopsis({ synopsis }: { synopsis: string }) {
  if (!synopsis.trim()) return null
  return <ExpandableDetails className="result-synopsis" label="Miről szól?">
    <p>{synopsis}</p>
  </ExpandableDetails>
}

createRoot(document.getElementById('root')!).render(<AppErrorBoundary><App /></AppErrorBoundary>)
