import { memo, useLayoutEffect, useRef, useState } from 'react'
import { Check, Clock3, MinusCircle } from 'lucide-react'
import type { RoomParticipant, RoundSnapshot } from '../../shared/rooms'
import { StateIcon } from './Controls'

export const LobbyList = memo(function LobbyList({ participants, viewerId, host, busy, remove }: {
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

interface RoundProgressProps {
  participants: RoundSnapshot['participants']
  viewerId: string
  busy: boolean
  voting: boolean
  remove?: (participant: RoundSnapshot['participants'][number]) => void
}

export const RoundProgress = memo(function RoundProgress({ participants, viewerId, busy, voting, remove }: RoundProgressProps) {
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
