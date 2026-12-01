import { useCallback, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import type { RoomSnapshot } from '../shared/rooms'
import { getRoom, pingRoomPresence, RoomError } from './room-api'

export type TerminalRoomError = 'AUTH_REQUIRED' | 'ROOM_NOT_FOUND'

export function terminalRoomError(error: unknown): TerminalRoomError | undefined {
  if (error instanceof RoomError && (error.code === 'AUTH_REQUIRED' || error.code === 'ROOM_NOT_FOUND')) return error.code
}

const pollDelay = 2500
const maxRetryDelay = 30_000
const heartbeatDelay = 60_000

export function useRoomUpdates(
  code: string, token: string | null, enabled: boolean,
  onSnapshot: (snapshot: RoomSnapshot) => void, onTerminal: (error: TerminalRoomError) => void,
) {
  const [httpUnavailable, setHttpUnavailable] = useState(false)
  const [liveUnavailable, setLiveUnavailable] = useState(false)
  const refreshRoom = useRef<() => void>(undefined)
  const refresh = useCallback(() => refreshRoom.current?.(), [])

  useEffect(() => {
    if (!enabled) return
    const socket = token ? io({ auth: { code, token }, autoConnect: false, timeout: 4000 }) : null
    const lifetime = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let refreshing = false
    let queuedRefresh = false
    let retryDelay = pollDelay
    let socketRetryDelay = pollDelay
    let socketRetryAt = 0
    let heartbeatInFlight = false

    function reportTerminal(error: unknown) {
      const terminal = terminalRoomError(error)
      if (!terminal || lifetime.signal.aborted) return false
      lifetime.abort()
      onTerminal(terminal)
      return true
    }

    async function heartbeat() {
      if (!token || lifetime.signal.aborted || heartbeatInFlight) return
      heartbeatInFlight = true
      try {
        await pingRoomPresence(code, token, lifetime.signal)
      } catch (error) {
        reportTerminal(error)
      } finally {
        heartbeatInFlight = false
      }
    }

    async function read() {
      clearTimeout(timer)
      if (lifetime.signal.aborted || document.hidden) return
      if (refreshing) {
        queuedRefresh = true
        return
      }

      refreshing = true
      let failed = false
      try {
        const next = await getRoom(code, token, lifetime.signal)
        if (lifetime.signal.aborted) return
        onSnapshot(next)
        setHttpUnavailable(false)
        setLiveUnavailable(Boolean(socket && !socket.connected))
        retryDelay = pollDelay
      } catch (error) {
        if (lifetime.signal.aborted) return
        if (reportTerminal(error)) return
        failed = true
        setHttpUnavailable(true)
      } finally {
        refreshing = false
        if (!lifetime.signal.aborted && !document.hidden) {
          if (queuedRefresh) {
            queuedRefresh = false
            void read()
          } else if (failed || !socket?.connected) {
            timer = setTimeout(tick, retryDelay)
            if (failed) retryDelay = Math.min(retryDelay * 2, maxRetryDelay)
          }
        }
      }
    }

    function tick() {
      if (lifetime.signal.aborted) return
      if (socket && !socket.connected && !socket.active && Date.now() >= socketRetryAt) {
        socketRetryAt = Date.now() + socketRetryDelay
        socketRetryDelay = Math.min(socketRetryDelay * 2, maxRetryDelay)
        socket.connect()
      }
      void read()
    }

    function connected() {
      socketRetryAt = 0
      socketRetryDelay = pollDelay
      setLiveUnavailable(false)
      void read()
    }

    function disconnected() {
      setLiveUnavailable(true)
      void read()
    }

    function onVisibilityChange() {
      if (document.hidden) clearTimeout(timer)
      else {
        void heartbeat()
        tick()
      }
    }

    refreshRoom.current = tick
    socket?.on('connect', connected)
    socket?.on('room:changed', read)
    socket?.on('disconnect', disconnected)
    socket?.on('connect_error', disconnected)
    document.addEventListener('visibilitychange', onVisibilityChange)
    const heartbeatTimer = token ? setInterval(heartbeat, heartbeatDelay) : undefined
    void heartbeat()
    tick()

    return () => {
      lifetime.abort()
      clearTimeout(timer)
      clearInterval(heartbeatTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      socket?.removeAllListeners()
      socket?.disconnect()
      refreshRoom.current = undefined
    }
  }, [code, enabled, onSnapshot, onTerminal, token])

  return { httpUnavailable, liveUnavailable, refresh }
}
