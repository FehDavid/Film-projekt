import { useCallback, useEffect, useRef, useState } from 'react'
import type { RoomSnapshot } from '../shared/rooms'
import { getRoom, pingRoomPresence, RoomError } from './room-api'

export type TerminalRoomError = 'AUTH_REQUIRED' | 'ROOM_NOT_FOUND'

export function terminalRoomError(error: unknown): TerminalRoomError | undefined {
  if (error instanceof RoomError && (error.code === 'AUTH_REQUIRED' || error.code === 'ROOM_NOT_FOUND')) return error.code
}

const pollDelay = 2500
const maxRetryDelay = 30_000
const maxTimerDelay = 2_147_483_647
const heartbeatDelay = 60_000

interface RoomSocket {
  active: boolean
  connected: boolean
  connect(): void
  disconnect(): void
  removeAllListeners(): void
  on(event: 'connect' | 'disconnect' | 'connect_error', listener: () => void): void
  on(event: 'room:changed', listener: (event: { revision: number }) => void): void
}

interface RoomUpdateCallbacks {
  getRevision: () => number
  isSaving: () => boolean
  onSnapshot: (snapshot: RoomSnapshot, source: 'live' | 'restore') => void
  onTerminal: (error: TerminalRoomError) => void
  onHttpUnavailable: (unavailable: boolean) => void
  onLiveUnavailable: (unavailable: boolean) => void
}

async function loadRoomSocket(code: string, token: string): Promise<RoomSocket> {
  const { io } = await import('socket.io-client')
  return io({ auth: { code, token }, autoConnect: false, timeout: 4000 })
}

export function subscribeRoomUpdates(
  code: string, token: string | null, callbacks: RoomUpdateCallbacks, loadSocket = loadRoomSocket,
) {
  const { getRevision, isSaving, onSnapshot, onTerminal, onHttpUnavailable, onLiveUnavailable } = callbacks
  const lifetime = new AbortController()
  const { signal } = lifetime
  let socket: RoomSocket | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let refreshing = false
  let queuedRefresh = false
  let announcedRevision = -1
  let retryDelay = pollDelay
  let retryAt = 0
  let socketRetryDelay = pollDelay
  let socketRetryAt = 0
  let heartbeatInFlight = false
  let restoring = false

  function reportTerminal(error: unknown) {
    const terminal = terminalRoomError(error)
    if (!terminal || signal.aborted) return false
    lifetime.abort()
    onTerminal(terminal)
    return true
  }

  async function heartbeat() {
    if (!token || signal.aborted || heartbeatInFlight) return
    heartbeatInFlight = true
    try {
      await pingRoomPresence(code, token, signal)
    } catch (error) {
      reportTerminal(error)
    } finally {
      heartbeatInFlight = false
    }
  }

  function scheduleRetry() {
    timer = setTimeout(tick, Math.min(retryAt - Date.now(), maxTimerDelay))
  }

  async function read() {
    clearTimeout(timer)
    if (signal.aborted || document.hidden) return
    if (Date.now() < retryAt) return scheduleRetry()
    if (refreshing) {
      queuedRefresh = true
      return
    }

    refreshing = true
    const restoringRead = restoring
    restoring = false
    const expectedRevision = announcedRevision
    let caughtUp = false
    let serverRetryAt: number | undefined
    try {
      const next = await getRoom(code, token, signal)
      if (signal.aborted) return
      onSnapshot(next, restoringRead || restoring || document.hidden ? 'restore' : 'live')
      onHttpUnavailable(false)
      onLiveUnavailable(Boolean(token && !socket?.connected))
      caughtUp = next.revision >= expectedRevision
      if (caughtUp) retryDelay = pollDelay
    } catch (error) {
      if (signal.aborted || reportTerminal(error)) return
      if (error instanceof RoomError) serverRetryAt = error.retryAt
      restoring = true
      onHttpUnavailable(true)
    } finally {
      refreshing = false
      if (!caughtUp) {
        retryAt = serverRetryAt ?? Date.now() + retryDelay
        retryDelay = Math.min(retryDelay * 2, maxRetryDelay)
        queuedRefresh = false
      }
      if (!signal.aborted && !document.hidden) {
        if (!caughtUp) {
          scheduleRetry()
        } else if (queuedRefresh) {
          queuedRefresh = false
          void read()
        } else if (!socket?.connected) {
          timer = setTimeout(tick, pollDelay)
        } else {
          flushChanges()
        }
      }
    }
  }

  function flushChanges() {
    // A mutation returns its own snapshot and may cover its Socket.IO notification.
    if (!refreshing && !isSaving() && announcedRevision > getRevision() && Date.now() >= retryAt) void read()
  }

  function changed(event: { revision: number }) {
    if (!Number.isSafeInteger(event?.revision) || event.revision <= announcedRevision) return
    announcedRevision = event.revision
    flushChanges()
  }

  function connectSocket() {
    if (socket && !socket.connected && !socket.active && Date.now() >= socketRetryAt) {
      socketRetryAt = Date.now() + socketRetryDelay
      socketRetryDelay = Math.min(socketRetryDelay * 2, maxRetryDelay)
      socket.connect()
    }
  }

  function tick() {
    if (signal.aborted) return
    const wasConnected = socket?.connected
    connectSocket()
    // A synchronous connect already started a read in connected().
    if (wasConnected || !socket?.connected) void read()
  }

  function connected() {
    restoring = true
    socketRetryAt = 0
    socketRetryDelay = pollDelay
    onLiveUnavailable(false)
    void read()
  }

  function disconnected() {
    restoring = true
    onLiveUnavailable(true)
    void read()
  }

  function onVisibilityChange() {
    restoring = true
    if (document.hidden) clearTimeout(timer)
    else {
      void heartbeat()
      tick()
    }
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  const heartbeatTimer = token ? setInterval(heartbeat, heartbeatDelay) : undefined
  void heartbeat()
  if (!document.hidden) timer = setTimeout(tick, pollDelay)
  if (token) {
    void loadSocket(code, token).then(next => {
      if (signal.aborted) return
      socket = next
      socket.on('connect', connected)
      socket.on('room:changed', changed)
      socket.on('disconnect', disconnected)
      socket.on('connect_error', disconnected)
      connectSocket()
    }).catch(() => {
      if (!signal.aborted) onLiveUnavailable(true)
    })
  }

  function stop() {
    lifetime.abort()
    clearTimeout(timer)
    clearInterval(heartbeatTimer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    socket?.removeAllListeners()
    socket?.disconnect()
  }

  return { refresh: tick, flushChanges, stop }
}

export function useRoomUpdates(
  code: string, token: string | null, enabled: boolean,
  { getRevision, isSaving, onSnapshot, onTerminal }: Omit<RoomUpdateCallbacks, 'onHttpUnavailable' | 'onLiveUnavailable'>,
) {
  const [httpUnavailable, setHttpUnavailable] = useState(false)
  const [liveUnavailable, setLiveUnavailable] = useState(false)
  const subscription = useRef<ReturnType<typeof subscribeRoomUpdates>>(undefined)
  const refresh = useCallback(() => subscription.current?.refresh(), [])
  const flushChanges = useCallback(() => subscription.current?.flushChanges(), [])

  useEffect(() => {
    if (!enabled) return
    const connection = subscribeRoomUpdates(code, token, {
      getRevision, isSaving, onSnapshot, onTerminal,
      onHttpUnavailable: setHttpUnavailable, onLiveUnavailable: setLiveUnavailable,
    })
    subscription.current = connection
    return () => {
      connection.stop()
      subscription.current = undefined
    }
  }, [code, enabled, getRevision, isSaving, onSnapshot, onTerminal, token])

  return { httpUnavailable, liveUnavailable, refresh, flushChanges }
}
