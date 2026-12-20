import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { RoomConfirmation } from '../hooks/useRoomActions'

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

export function ConfirmRoomAction({ confirmation, completed, cancel, confirm }: {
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
