import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RoomSnapshot } from '../../shared/rooms.js'
import { requestSoloRound } from '../../src/movie-api.js'
import type { Movie, Preference } from '../../src/movie-types.js'
import { closeRoom, createRoom, deleteRoom, getRoom, joinRoom, joinRoomByCode, leaveRoom, pingRoomPresence, readRoomToken, RoomError } from '../../src/room-api.js'

const host = { id: 'a4a7c3d5-5690-4d46-bc81-43545201c316', nickname: 'Host', role: 'host' } as const
const lobby: RoomSnapshot = {
  code: 'test-room', stage: 'lobby', revision: 2, participants: [host], viewer: host,
  roundId: null, round: null, inviteUrl: 'http://127.0.0.1:5173/?room=test-room',
}

function serviceUnavailable(error: unknown) {
  return error instanceof RoomError && error.code === 'SERVICE_UNAVAILABLE'
}

test('rejects a successful response missing the participant list', async (context) => {
  const { participants: _participants, ...incomplete } = lobby
  context.mock.method(globalThis, 'fetch', async () => Response.json(incomplete))
  await assert.rejects(getRoom(lobby.code, null), serviceUnavailable)
})

test('rejects a successful response with a malformed nested round', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    ...lobby, stage: 'movies', roundId: '45710b14-5c74-4459-b0a8-501118d52ffe',
    round: {
      participants: [{ ...host, submitted: true, removed: false, voteCompleted: false }],
      myPreference: { genres: ['comedy'], familiarity: 'any' }, movies: [], expanded: false,
      viewerRemoved: false, voting: { nextMovieId: 'arrival', completed: 0, total: 2 },
      result: { completed: 2, cutoffTied: false, kind: 'winner', shortlist: {} },
    },
  }))
  await assert.rejects(getRoom(lobby.code, null), serviceUnavailable)
})

test('returns a valid lobby and retains a known API error', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async () => Response.json(lobby))
  assert.deepEqual(await getRoom(lobby.code, null), lobby)
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 'ROOM_NOT_FOUND' }, { status: 404 }))
  await assert.rejects(getRoom(lobby.code, null), (error) => error instanceof RoomError && error.code === 'ROOM_NOT_FOUND')
})

test('loads an invite and a solo round without the static AbortSignal methods', async (context) => {
  for (const key of ['any', 'timeout'] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(AbortSignal, key)!
    Reflect.deleteProperty(AbortSignal, key)
    context.after(() => { Object.defineProperty(AbortSignal, key, descriptor) })
  }

  const movies: Movie[] = Array.from({ length: 10 }, (_, index) => ({
    id: `movie-${index}`, title: `Film ${index}`, year: 2000, duration: 90,
    genres: ['comedy'], familiarity: 'known', synopsis: 'Story',
  }))
  const preference: Preference = { genres: ['comedy'], familiarity: 'any' }
  const signal = new AbortController().signal
  const metadata = Object.fromEntries(movies.map(({ id }) => [id, {
    posterUrl: 'https://image.tmdb.org/t/p/w500/poster.jpg', imdbRating: 7,
  }]))
  context.mock.method(globalThis, 'fetch', async (path: string) =>
    Response.json(path === '/api/movies/solo-rounds' ? { movies, expanded: false, metadata } : lobby))

  assert.deepEqual(await getRoom(lobby.code, null, signal), lobby)
  assert.deepEqual((await requestSoloRound(preference, signal))?.movies, movies)
  delete metadata[movies[0].id]
  assert.equal(await requestSoloRound(preference, signal), undefined)
})

test('forwards an already aborted room request and cancels an active one', async (context) => {
  const abortError = new DOMException('Canceled by caller', 'AbortError')
  const controller = new AbortController()
  context.mock.method(globalThis, 'fetch', async (_path: string, { signal }: RequestInit) => {
    return new Promise((_resolve, reject) => {
      if (signal?.aborted) reject(signal.reason)
      else signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  })

  const pending = getRoom(lobby.code, null, controller.signal)
  controller.abort(abortError)
  await assert.rejects(pending, error => error === abortError)
  await assert.rejects(getRoom(lobby.code, null, controller.signal), error => error === abortError)
})

test('bounds the response body deadline and releases it for completed requests', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const controller = new AbortController()
  const signals: AbortSignal[] = []
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, { signal }: RequestInit) => {
    signals.push(signal!)
    return Response.json(lobby)
  })
  assert.deepEqual(await getRoom(lobby.code, null, controller.signal), lobby)
  controller.abort()

  let readingBody!: () => void
  const bodyStarted = new Promise<void>(resolve => { readingBody = resolve })
  fetch.mock.mockImplementationOnce(async (_path: string, { signal }: RequestInit) => Object.assign(new Response(), {
    json: () => new Promise((_resolve, reject) => {
      readingBody()
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    }),
  }))
  const pending = getRoom(lobby.code, null)
  await bodyStarted
  context.mock.timers.tick(8000)
  assert.equal(signals[0].aborted, false)
  await assert.rejects(pending, serviceUnavailable)
})

test('maps an unknown API error code to a recoverable error', async (context) => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'SUPERSEDING_CODE' }, { status: 503 }))
  await assert.rejects(getRoom(lobby.code, null), serviceUnavailable)
})

test('retries room creation with the same idempotency key and stores the issued token', async (context) => {
  const token = 'a'.repeat(64)
  const { code } = lobby
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    Response.json({ room: lobby, token }))
  fetch.mock.mockImplementationOnce(async () => { throw Error('The response was lost') })
  await assert.rejects(createRoom(), serviceUnavailable)
  assert.deepEqual(await createRoom(), lobby)

  const [first, second] = fetch.mock.calls.map(call => new Headers(call.arguments[1]?.headers))
  const key = second.get('Idempotency-Key')
  assert.match(key ?? '', /^[a-f0-9]{64}$/)
  assert.equal(first.get('Idempotency-Key'), key)
  assert.equal(second.get('Authorization'), null)
  assert.notEqual(key, token)
  assert.equal(readRoomToken(code), token)
})

test('stores a separate server-issued guest token and rejects a wrong-room response', async (context) => {
  const code = 'guest-test-room'
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const token = 'b'.repeat(64)
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    Response.json({ room, token }))
  fetch.mock.mockImplementationOnce(async () => Response.json({ room: lobby, token }))
  await assert.rejects(joinRoom(code, 'Vendég'), serviceUnavailable)
  assert.equal(readRoomToken(code), null)
  assert.deepEqual(await joinRoom(code, 'Vendég'), room)
  const [first, second] = fetch.mock.calls.map(call => new Headers(call.arguments[1]?.headers))
  assert.match(second.get('Idempotency-Key') ?? '', /^[a-f0-9]{64}$/)
  assert.equal(first.get('Idempotency-Key'), second.get('Idempotency-Key'))
  assert.equal(second.get('Authorization'), null)
  assert.equal(readRoomToken(code), token)
})

test('code joins retry with the same key and resume using the canonical room and token', async context => {
  const code = 'long-invitation', token = 'c'.repeat(64)
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const calls: { path: string; headers: Headers; body?: string }[] = []
  context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    calls.push({ path, headers: new Headers(options.headers), body: options.body as string })
    if (calls.length === 1) throw new Error('interrupted')
    return Response.json(options.method === 'GET' ? room : { room, token })
  })
  await assert.rejects(joinRoomByCode('a1cd', 'Anna'), { code: 'INVALID_INPUT' })
  await assert.rejects(joinRoomByCode('abcd', 'Anna'), serviceUnavailable)
  assert.deepEqual(await joinRoomByCode('ABCD', 'Anna'), room)
  assert.equal(calls[0].path, '/api/rooms/join-by-code')
  assert.deepEqual(JSON.parse(calls[0].body!), { joinCode: 'ABCD', nickname: 'Anna' })
  assert.match(calls[0].headers.get('Idempotency-Key')!, /^[a-f0-9]{64}$/)
  assert.equal(calls[0].headers.get('Idempotency-Key'), calls[1].headers.get('Idempotency-Key'))
  assert.equal(readRoomToken(code), token)
  assert.deepEqual(await joinRoomByCode('ABCD', 'Anna'), room)
  assert.equal(calls[2].path, `/api/rooms/${code}`)
  assert.equal(calls[2].headers.get('Authorization'), `Bearer ${token}`)
})

test('uses a fresh join key when a previous attempt already lost room membership', async (context) => {
  const code = 'expired-join-room'
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    Response.json({ room, token: 'e'.repeat(64) }))
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 'AUTH_REQUIRED' }, { status: 401 }))

  await assert.rejects(joinRoom(code, 'Vendég'), error => error instanceof RoomError && error.code === 'AUTH_REQUIRED')
  await joinRoom(code, 'Vendég')
  const [first, second] = fetch.mock.calls.map(call => new Headers(call.arguments[1]?.headers))
  assert.notEqual(first.get('Idempotency-Key'), second.get('Idempotency-Key'))
})

test('sends the current round ID with authenticated closure and decodes the closed response', async (context) => {
  const roundId = '45710b14-5c74-4459-b0a8-501118d52ffe'
  const room: RoomSnapshot = { ...lobby, stage: 'closed', roundId }
  const token = 'c'.repeat(64)
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    Response.json(room))

  assert.deepEqual(await closeRoom(room.code, token, roundId), room)
  const [[path, options]] = fetch.mock.calls.map(call => call.arguments)
  assert(options)
  assert.equal(path, '/api/rooms/test-room/close')
  assert.equal(options.method, 'POST')
  assert.equal(new Headers(options.headers).get('Authorization'), `Bearer ${token}`)
  assert.deepEqual(JSON.parse(String(options.body)), { roundId })
})

test('accepts empty responses from presence, leave and delete and retains rate limiting errors', async (context) => {
  const token = 'd'.repeat(64)
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    new Response(null, { status: 204 }))
  await pingRoomPresence(lobby.code, token)
  await leaveRoom(lobby.code, token)
  await deleteRoom(lobby.code, token)
  assert.deepEqual(fetch.mock.calls.map(call => {
    const [path, options] = call.arguments
    assert(options)
    return [path, options.method, new Headers(options.headers).get('Authorization')]
  }), [
    ['/api/rooms/test-room/presence', 'POST', `Bearer ${token}`],
    ['/api/rooms/test-room/leave', 'POST', `Bearer ${token}`],
    ['/api/rooms/test-room', 'DELETE', `Bearer ${token}`],
  ])
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 'RATE_LIMITED' }, { status: 429 }))
  await assert.rejects(pingRoomPresence(lobby.code, token), error => error instanceof RoomError && error.code === 'RATE_LIMITED')
})
