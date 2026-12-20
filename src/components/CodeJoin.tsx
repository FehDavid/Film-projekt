import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { RoomErrorCode, RoomSnapshot } from '../../shared/rooms'
import { joinRoomByCode, RoomError } from '../room-api'
import { PressButton, NicknameField, FlowHeader } from './Controls'
import { roomErrors } from '../room-errors'

const joinErrors: Partial<Record<RoomErrorCode, string>> = {
  ROOM_NOT_FOUND: 'Nem található ilyen szoba. Ellenőrizd a kódot.',
  ROOM_FULL: 'A szoba megtelt.',
  ROOM_STARTED: 'A játék már elkezdődött.',
  RATE_LIMITED: 'Túl sok próbálkozás. Próbáld újra egy perc múlva.',
  INVALID_INPUT: roomErrors.INVALID_INPUT,
}

export function CodeJoin({ back, enterRoom }: { back: () => void; enterRoom: (room: RoomSnapshot) => void }) {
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
