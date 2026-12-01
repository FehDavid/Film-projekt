import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RoomSnapshot } from '../../shared/rooms.js'
import { closeRoom, createRoom, deleteRoom, getRoom, joinRoom, leaveRoom, pingRoomPresence, readRoomToken, RoomError } from '../../src/room-api.js'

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

  const [first, second] = fetch.mock.calls.map(call => new Headers(call.arguments[1].headers))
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
  const [first, second] = fetch.mock.calls.map(call => new Headers(call.arguments[1].headers))
  assert.match(second.get('Idempotency-Key') ?? '', /^[a-f0-9]{64}$/)
  assert.equal(first.get('Idempotency-Key'), second.get('Idempotency-Key'))
  assert.equal(second.get('Authorization'), null)
  assert.equal(readRoomToken(code), token)
})

test('uses a fresh join key when a previous attempt already lost room membership', async (context) => {
  const code = 'expired-join-room'
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    Response.json({ room, token: 'e'.repeat(64) }))
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 'AUTH_REQUIRED' }, { status: 401 }))

  await assert.rejects(joinRoom(code, 'Vendég'), error => error instanceof RoomError && error.code === 'AUTH_REQUIRED')
  await joinRoom(code, 'Vendég')
  const [first, second] = fetch.mock.calls.map(call => new Headers(call.arguments[1].headers))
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
    return [path, options.method, new Headers(options.headers).get('Authorization')]
  }), [
    ['/api/rooms/test-room/presence', 'POST', `Bearer ${token}`],
    ['/api/rooms/test-room/leave', 'POST', `Bearer ${token}`],
    ['/api/rooms/test-room', 'DELETE', `Bearer ${token}`],
  ])
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 'RATE_LIMITED' }, { status: 429 }))
  await assert.rejects(pingRoomPresence(lobby.code, token), error => error instanceof RoomError && error.code === 'RATE_LIMITED')
})
