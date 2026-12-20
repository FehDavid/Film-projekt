import { useEffect, useId, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { X } from 'lucide-react'
import type { RoomSnapshot } from '../shared/rooms'
import { createRoom } from './room-api'
import { loadSession, newSession, saveSession, type PlayMode, type Session } from './session'
import { AppErrorBoundary } from './app-error-boundary'
import { Home } from './components/Home'
import { CodeJoin } from './components/CodeJoin'
import { roomErrorMessage } from './room-errors'
import { SoloFlow } from './flows/SoloFlow'
import { RoomFlow } from './flows/RoomFlow'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow-condensed/latin-ext-700.css'
import './styles.css'
import './flow.css'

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
      : session ? <SoloFlow session={session} update={setSession} home={home} />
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

createRoot(document.getElementById('root')!).render(<AppErrorBoundary><App /></AppErrorBoundary>)
