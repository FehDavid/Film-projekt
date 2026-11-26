import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Check, UserRound, X } from 'lucide-react'
import { io } from 'socket.io-client'
import type { RoomErrorCode, RoomSnapshot } from '../shared/rooms'
import { genres, type Genre, type Movie } from './catalog'
import { votes, type Vote } from './results'
import { createRoom, getRoom, joinRoom, readRoomToken, RoomError, setRoomNickname, startRoom } from './room-api'
import { beginVoting, loadSession, newSession, saveSession, type PlayMode, type Session } from './session'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow-condensed/latin-ext-700.css'
import './styles.css'
import './flow.css'

const genreEntries = Object.entries(genres) as [Genre, string][]
const voteOptions = Object.keys(votes) as Vote[]
const familiarityOptions = [
  ['known', 'Ismert filmet'],
  ['hidden', 'Kevésbé ismert filmet'],
  ['any', 'Jöhet mindkettő'],
] as const
const roomErrors: Record<RoomErrorCode, string> = {
  AUTH_REQUIRED: 'A szobakapcsolat lejárt. Nyisd meg újra a meghívót.',
  INVALID_INPUT: 'Adj meg egy 1–24 karakteres becenevet.',
  ROOM_NOT_FOUND: 'A szoba nem található. Ellenőrizd a meghívó linkjét.',
  ROOM_FULL: 'A szoba megtelt. Legfeljebb tízen csatlakozhatnak.',
  ROOM_STARTED: 'A kör már elindult.',
  HOST_ONLY: 'A kört a házigazda indíthatja el.',
  NOT_ENOUGH_PARTICIPANTS: 'A kör indításához legalább két résztvevőnek kell megadnia a becenevét.',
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
  const help = useRef<HTMLDialogElement>(null)
  const voteCount = session ? Object.keys(session.ballots).length : 0
  const pageKey = session ? session.stage + voteCount : 'home'

  useEffect(() => saveSession(session), [session])

  useEffect(() => {
    if (room) return
    window.scrollTo(0, 0)
    const heading = document.querySelector<HTMLElement>('main .movie-copy h2') ?? document.querySelector<HTMLElement>('main h1')
    heading?.focus({ preventScroll: true })
  }, [pageKey, room])

  function home() {
    if (room) {
      const url = new URL(location.href)
      url.searchParams.delete('room')
      history.replaceState(history.state, '', url)
      setRoom(null)
      return
    }
    if (voteCount > 0 && session?.stage === 'voting'
      && !window.confirm('Kilépsz a körből? Az eddigi szavazataid törlődnek.')) return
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
        <a className="brand" href="./" onClick={event => { event.preventDefault(); home() }}>
          Ma nálam <em>film</em>
        </a>
        <button className="help-link" onClick={() => help.current?.showModal()}>
          Hogyan működik?
        </button>
      </div>
    </header>
    {room ? <RoomFlow key={room.code} {...room} home={home} />
      : session ? <FilmFlow session={session} update={setSession} home={home} />
        : <Home onStart={start} creatingRoom={creatingRoom} error={createError} />}
    <dialog ref={help} aria-labelledby="help-title">
      <div className="dialog-heading">
        <h2 id="help-title">Hogyan működik?</h2>
        <form method="dialog"><button className="icon-button" aria-label="Bezárás"><X aria-hidden /></button></form>
      </div>
      <ol>
        <li>Egyéni módban válassz műfajt, majd szavazz a tíz kiválasztott filmre.</li>
        <li>Társas módban oszd meg a meghívót. A házigazda elindíthatja a műfajválasztást, ha legalább ketten megadtátok a beceneveteket.</li>
      </ol>
      <p className="muted">A társas mód jelenleg a műfajválasztásig érhető el.</p>
    </dialog>
  </>
}

function Home({ onStart, creatingRoom, error }: { onStart: (mode: PlayMode) => void; creatingRoom: boolean; error: string }) {
  const [selectedMode, setSelectedMode] = useState<PlayMode | null>(null)

  return <main className="site-width home">
    <div className="home-copy">
      <h1 tabIndex={-1}>Kivel filmezel<br /><em>ma este?</em></h1>
      <p>Válassz műfajt, aztán szavazz a tíz filmre.</p>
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
        {selectedMode && <button className="button primary home-start" disabled={creatingRoom} onClick={() => onStart(selectedMode)}>
          {creatingRoom ? 'Szoba létrehozása…' : 'Kezdés'}
        </button>}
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
  update: (session: Session) => void
  home: () => void
}

function FilmFlow({ session, update, home }: FlowProps) {
  const { stage, movies, ballots, expanded, preference } = session
  const currentIndex = Object.keys(ballots).length
  const { familiarity } = preference
  const back = stage === 'familiarity' ? () => update({ ...session, stage: 'genres' }) : home
  const backLabel = stage === 'familiarity' ? 'Műfajok' : 'Kezdőlap'
  const wide = stage === 'voting' || stage === 'results'

  function submitPreference(event: FormEvent) {
    event.preventDefault()
    if (familiarity) update(beginVoting(session))
  }

  function castVote(vote: Vote) {
    const movie = movies[currentIndex]
    if (!movie) return
    update({
      ...session, ballots: { ...ballots, [movie.id]: vote },
      stage: currentIndex + 1 < movies.length ? 'voting' : 'results',
    })
  }

  return <main className={`site-width flow${wide ? ' wide' : ''}${stage === 'voting' ? ' voting' : ''}`}>
    {stage !== 'voting' && <button className="flow-back" onClick={back}><ArrowLeft size={17} aria-hidden /> {backLabel}</button>}
    {stage === 'genres' && <GenrePicker selected={preference.genres}
      update={genres => update({ ...session, preference: { ...preference, genres } })}
      next={() => update({ ...session, stage: 'familiarity' })} />}
    {stage === 'familiarity' && <>
      <FlowHeader kicker="2 / 2 · Beállítások" title="Mennyire ismert filmet keresel?" />
      <form onSubmit={submitPreference}>
        <div className="familiarity-list">
          {familiarityOptions.map(([value, label]) =>
            <button type="button" key={value} className="familiarity-option" aria-pressed={familiarity === value}
              onClick={() => update({ ...session, preference: { ...preference, familiarity: value } })}>
              <span>{label}</span>
            </button>,
          )}
        </div>
        <div className="flow-actions"><button className="button primary" disabled={!familiarity}>Szavazás indítása</button></div>
      </form>
    </>}
    {stage === 'voting' && movies[currentIndex] && <>
      <FlowHeader title="Szavazz a filmekre" />
      <Progress value={currentIndex + 1} total={movies.length} label="film" context="Egyéni válogatás" />
      <MovieCard key={movies[currentIndex].id} movie={movies[currentIndex]} />
      <VoteControls key={`vote-${movies[currentIndex].id}`} onConfirm={castVote} last={currentIndex === movies.length - 1} />
      {expanded && currentIndex === 0 && <p className="flow-alert">Kibővítettük a válogatást, hogy tíz különböző filmből választhass.</p>}
    </>}
    {stage === 'results' && <>
      <SoloResults session={session} />
      <div className="flow-actions">
        <button className="button secondary" onClick={home}>Kezdőlap</button>
        <button className="button primary" onClick={() => update(beginVoting(session, session.offset + 1))}>Új válogatás</button>
      </div>
    </>}
  </main>
}

function GenrePicker({ selected, update, next }: { selected: Genre[]; update: (genres: Genre[]) => void; next?: () => void }) {
  function toggleGenre(genre: Genre) {
    const changed = selected.includes(genre) ? selected.filter(value => value !== genre) : [...selected, genre]
    if (changed.length <= 3) update(changed)
  }

  return <>
    <FlowHeader kicker={next ? '1 / 2 · Beállítások' : 'Társas mód'} title="Milyen műfajhoz van kedved?">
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
      <button className="button primary" disabled={!next || !selected.length} onClick={next}>Tovább</button>
    </div>
    {!next && <p className="flow-alert">A társas kör jelenleg a műfajválasztásig érhető el.</p>}
  </>
}

function VoteControls({ onConfirm, last }: { onConfirm: (vote: Vote) => void; last: boolean }) {
  const [selected, setSelected] = useState<Vote | null>(null)

  return <>
    <div className="vote-grid" role="group" aria-label="Szavazat">
      {voteOptions.map(vote => <button key={vote} className="vote-button" data-vote={vote}
        aria-pressed={selected === vote} onClick={() => setSelected(vote)}>
        {votes[vote]}<Check className="vote-check" size={14} aria-hidden />
      </button>)}
    </div>
    <div className="vote-actions">
      <button className="button primary vote-next" disabled={!selected}
        onClick={event => { if (selected && event.detail <= 1) onConfirm(selected) }}>
        {last ? 'Szavazás befejezése' : 'Tovább'}
      </button>
    </div>
  </>
}

function RoomFlow({ code, initialSnapshot, home }: { code: string; initialSnapshot?: RoomSnapshot; home: () => void }) {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(initialSnapshot ?? null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [connectionOffline, setConnectionOffline] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState<'nickname' | 'start' | null>(null)
  const [nickname, setNickname] = useState('')
  const [selectedGenres, setSelectedGenres] = useState<Genre[]>([])
  const main = useRef<HTMLElement>(null)
  const retryConnection = useRef<(() => void) | null>(null)
  const trimmedNickname = nickname.trim()
  const nicknameTooLong = Array.from(trimmedNickname).length > 24
  const viewer = snapshot?.viewer
  const token = viewer ? readRoomToken(code) : null
  const host = viewer?.role === 'host'
  const stage = snapshot?.stage
  const screen = viewer ? stage : stage === 'lobby' ? 'invite' : stage
  const occupiedSeats = snapshot ? snapshot.participants.length
    + Number(!snapshot.participants.some(participant => participant.role === 'host')) : 0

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
      retry()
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
    window.scrollTo(0, 0)
    main.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [screen])

  async function saveNickname(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!trimmedNickname || nicknameTooLong || pending) return

    setPending('nickname')
    setActionError('')
    try {
      const next = host && token
        ? await setRoomNickname(code, token, trimmedNickname)
        : await joinRoom(code, trimmedNickname)
      updateSnapshot(next)
    } catch (error) {
      setActionError(roomErrorMessage(error))
    } finally {
      setPending(null)
    }
  }

  async function startRound() {
    if (!snapshot || !host || !viewer.nickname || !token || pending || snapshot.participants.length < 2) return
    setPending('start')
    setActionError('')
    try {
      updateSnapshot(await startRoom(code, token))
    } catch (error) {
      setActionError(roomErrorMessage(error))
    } finally {
      setPending(null)
    }
  }

  return <main className="site-width flow" ref={main}>
    <button className="flow-back" onClick={home}><ArrowLeft size={17} aria-hidden /> Kezdőlap</button>
    {!snapshot && <>
      <FlowHeader kicker="Társas mód" title="Várószoba" />
      {loadError ? <>
        <p className="flow-alert" role="alert">{loadError}</p>
        <button className="button secondary" onClick={() => { setLoadError(''); setAttempt(attempt + 1) }}>Újrapróbálás</button>
      </> : <p role="status">A szoba betöltése…</p>}
    </>}
    {snapshot?.stage === 'genres' && (viewer
      ? <GenrePicker selected={selectedGenres} update={setSelectedGenres} />
      : <FlowHeader kicker="Társas mód" title="A kör már elindult" />)}
    {snapshot?.stage === 'lobby' && <>
      <FlowHeader kicker="Társas mód" title="Várószoba">
        {host ? 'Küldd el a meghívót a többieknek, majd indítsd el a műfajválasztást.'
          : viewer ? 'A házigazda indítja majd a műfajválasztást.' : 'Adj meg egy becenevet a csatlakozáshoz.'}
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
      {actionError && <p className="flow-alert" role="alert">{actionError}</p>}
    </>}
    {viewer && connectionOffline && <div className="flow-actions">
      <span className="muted" role="status">Az élő kapcsolat megszakadt. Újracsatlakozás…</span>
      <button className="button secondary" onClick={() => retryConnection.current?.()}>Frissítés</button>
    </div>}
  </main>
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

function MovieCard({ movie }: { movie: Movie }) {
  return <article className="movie-card">
    <div className="movie-poster" data-genre={movie.genres[0]} aria-hidden>
      <span className="poster-year">{movie.year}</span><span>{movie.title}</span>
    </div>
    <div className="movie-copy">
      <h2 tabIndex={-1}>{movie.title}</h2>
      <MovieMetadata movie={movie} />
      <p className="movie-synopsis">{movie.synopsis}</p>
    </div>
  </article>
}

function MovieMetadata({ movie }: { movie: Movie }) {
  return <p className="movie-meta">{movie.year} · {movie.duration} perc · {movie.genres.map(genre => genres[genre]).join(', ')}</p>
}

function ResultSynopsis({ synopsis }: { synopsis: string }) {
  return <details className="result-synopsis">
    <summary>Miről szól?</summary>
    <p>{synopsis}</p>
  </details>
}

function SoloResults({ session }: { session: Session }) {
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
            <ResultSynopsis synopsis={movie.synopsis} />
          </li>,
        )}</ul>
      </section>,
    )}
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
