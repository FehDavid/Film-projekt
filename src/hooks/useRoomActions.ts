import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RoomParticipant, RoomSnapshot } from '../../shared/rooms'
import type { Preference } from '../movie-types'
import type { Vote } from '../results'
import {
  closeRoom, deleteRoom, forgetRoomToken, getRoom, joinRoom, leaveRoom, loadRoomInvite, readRoomToken,
  removeLobbyParticipant, removeRoundParticipant, restartRoom, RoomError, setRoomNickname, startRoom,
  submitRoomPreference, submitRoomVote,
} from '../room-api'
import { terminalRoomError, useRoomUpdates, type TerminalRoomError } from '../room-updates'
import { reconcileRoomSnapshot } from '../room-snapshot'
import { roomErrorMessage } from '../room-errors'

type RoomAction = 'nickname' | 'start' | 'restart' | 'preference' | 'removal' | 'lobbyRemoval' | 'vote' | 'close' | 'leave' | 'delete'
export type RoomConfirmation = { kind: 'restart' | 'close'; roundId: string } | { kind: 'leave' | 'delete' } |
  { kind: 'lobbyRemoval'; revision: number; participantId: string; nickname: string } |
  { kind: 'removal'; roundId: string; participantId: string; nickname: string }

export function useRoomActions(code: string, initialSnapshot: RoomSnapshot | undefined, home: () => void) {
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
  const actionInFlight = useRef<AbortController | null>(null)

  const viewer = snapshot?.viewer
  const token = viewer ? readRoomToken(code) : null
  const host = viewer?.role === 'host'
  const round = snapshot?.round
  const roundId = snapshot?.roundId
  const [introRoundId, setIntroRoundId] = useState(initialSnapshot?.stage === 'genres' ? initialSnapshot.roundId : null)
  const [resultRoundId, setResultRoundId] = useState<string | null>(null)
  const nextMovieId = round?.voting?.nextMovieId
  const hasGuests = snapshot?.participants.some(participant => participant.role === 'guest') ?? false
  const busy = pending !== null || needsSync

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

  function submitNickname(trimmedNickname: string) {
    void runRoomAction('nickname', signal => host && token
      ? setRoomNickname(code, token, trimmedNickname, signal)
      : joinRoom(code, trimmedNickname, signal), next => next.viewer?.nickname === trimmedNickname)
  }

  function startRound() {
    if (!snapshot || !host || !viewer.nickname || !token || !hasGuests) return
    void runRoomAction('start', signal => startRoom(code, token, snapshot.revision, signal),
      next => next.roundId !== null && next.roundId !== snapshot.roundId)
  }

  function submitPreference({ genres: selectedGenres, familiarity }: Preference) {
    if (!token || !roundId) return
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
    if (snapshot?.stage !== 'movies' || terminal || round?.viewerRemoved || !token || !roundId || !nextMovieId) return
    void runRoomAction('vote', signal => submitRoomVote(code, token, roundId, nextMovieId, vote, signal),
      next => next.roundId === roundId && Boolean(next.round?.voting && next.round.voting.nextMovieId !== nextMovieId), nextMovieId)
  }

  function retryLoad() {
    setLoadError('')
    setAttempt(current => current + 1)
  }

  function clearPreferenceError() {
    if (actionError?.action === 'preference') setActionError(null)
  }

  return {
    snapshot, terminal, hasToken: Boolean(token), host, hasGuests, introRoundId, resultRoundId,
    busy, pending, loadError, retryLoad, actionError, clearPreferenceError,
    needsSync, httpUnavailable, liveUnavailable, refresh,
    confirmation, setConfirmation, confirmLobbyRemoval, confirmRoundRemoval, confirmRoomAction,
    submitNickname, startRound, submitPreference, saveVote,
  }
}
