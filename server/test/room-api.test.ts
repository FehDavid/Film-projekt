import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RoomSnapshot, RoundSnapshot } from '../../shared/rooms.js'
import { requestSoloRound } from '../../src/movie-api.js'
import type { Movie, Preference } from '../../src/movie-types.js'
import { isRoomSnapshot, reconcileRoomSnapshot } from '../../src/room-snapshot.js'
import { invalidMovieIds, validMovieIds } from './movie-id-cases.js'
import { closeRoom, createRoom, deleteRoom, forgetRoomToken, getRoom, joinRoom, joinRoomByCode,
  leaveRoom, loadRoomInvite, pingRoomPresence, readRoomToken, RoomError } from '../../src/room-api.js'

const host = { id: 'a4a7c3d5-5690-4d46-bc81-43545201c316', nickname: 'Host', role: 'host' } as const
const lobby: RoomSnapshot = {
  code: 'test-room', stage: 'lobby', revision: 2, participants: [host], viewer: host,
  roundId: null, round: null, inviteUrl: 'http://127.0.0.1:5173/?room=test-room',
}

function serviceUnavailable(error: unknown) {
  return error instanceof RoomError && error.code === 'SERVICE_UNAVAILABLE'
}

test('unchanged reads keep the snapshot while stale and anonymous responses are rejected', () => {
  assert.equal(reconcileRoomSnapshot(null, lobby), lobby)
  for (let i = 0; i < 10; i++) assert.equal(reconcileRoomSnapshot(lobby, structuredClone(lobby)), lobby)
  assert.equal(reconcileRoomSnapshot(lobby, { ...lobby, revision: 1 }), undefined)
  assert.equal(reconcileRoomSnapshot(lobby, {
    ...lobby, code: 'other', inviteUrl: 'https://example.org/?room=other', revision: 3,
  }), undefined)
  const invite = { ...lobby, viewer: null, participants: [] }
  assert.equal(reconcileRoomSnapshot(lobby, invite), undefined)
  assert.equal(reconcileRoomSnapshot(invite, lobby), lobby)
  for (const change of [{ viewer: { ...host, nickname: 'New' } }, { viewer: { ...host, id: 'new' } },
    { joinCode: 'ABCD' }, { inviteUrl: 'https://example.org/?room=test-room' }]) {
    const next = { ...lobby, ...change }
    assert.deepEqual(reconcileRoomSnapshot(lobby, next), next)
  }
})

test('the lobby roster is reused across revisions until names, roles, membership or order change', () => {
  const guest = { id: 'g', nickname: 'Guest', role: 'guest' } as const
  const current = { ...lobby, participants: [host, guest] }
  const newer = { ...structuredClone(current), revision: 3 }
  const accepted = reconcileRoomSnapshot(current, newer)!
  assert.equal(accepted.revision, 3)
  assert.equal(accepted.participants, current.participants)
  for (const participants of [[host], [guest, host], [host, { ...guest, nickname: 'Other' }],
    [host, { ...guest, id: 'other' }], [host, { ...guest, role: 'host' as const }]]) {
    assert.equal(reconcileRoomSnapshot(current, { ...current, participants })?.participants, participants)
  }
})

const votingRoom: RoomSnapshot = {
  ...lobby, stage: 'movies', roundId: 'round',
  round: {
    participants: [{ ...host, submitted: true, removed: false, voteCompleted: false }],
    myPreference: { genres: ['drama'], familiarity: 'any' }, viewerRemoved: false, expanded: false,
    movies: [{ id: 'film', title: 'Film', genres: ['drama'], duration: 98, familiarity: 'known', year: 2018, synopsis: 'Story' }],
    metadata: { film: { posterUrl: null, imdbRating: null, pending: true } },
    voting: { nextMovieId: 'film', completed: 0, total: 1 }, result: null,
  },
}

test('room movie IDs are checked in cards, metadata and voting progress', () => {
  const round = votingRoom.round!
  for (const id of [...validMovieIds, ...invalidMovieIds]) {
    for (const change of [
      { movies: [{ ...round.movies[0], id }] },
      { metadata: { [id]: round.metadata!.film } },
      { voting: { ...round.voting!, nextMovieId: id } },
    ]) {
      assert.equal(isRoomSnapshot({ ...votingRoom, round: { ...round, ...change } }), validMovieIds.includes(id), id)
    }
  }
})

test('poster, rating and pending updates at the same revision keep both rosters', () => {
  assert.equal(reconcileRoomSnapshot(votingRoom, structuredClone(votingRoom)), votingRoom)
  const entry = votingRoom.round!.metadata!.film
  const variants: RoundSnapshot['metadata'][] = [undefined, {}, { film: { ...entry, posterUrl: '/poster.jpg' } },
    { film: { ...entry, imdbRating: 8 } }, { film: { ...entry, pending: false } }]
  for (const metadata of variants) {
    const next = structuredClone(votingRoom)
    next.round!.metadata = metadata
    const accepted = reconcileRoomSnapshot(votingRoom, next)!
    assert.deepEqual(accepted, next)
    assert.equal(accepted.participants, votingRoom.participants)
    assert.equal(accepted.round?.participants, votingRoom.round?.participants)
  }
})

test('round membership and progress changes are visible even at the same revision', () => {
  for (const field of ['removed', 'submitted', 'voteCompleted'] as const) {
    const next = structuredClone(votingRoom)
    const member = next.round!.participants[0]
    member[field] = !member[field]
    assert.equal(reconcileRoomSnapshot(votingRoom, next)?.round?.participants, next.round!.participants)
  }
  for (const change of [{ viewerRemoved: true }, { myPreference: null }, { movies: [] },
    { voting: { nextMovieId: null, completed: 1, total: 1 } },
    { result: { kind: 'empty' as const, completed: 1, cutoffTied: false, shortlist: [] } }]) {
    const next = { ...votingRoom, round: { ...votingRoom.round!, ...change } }
    assert.deepEqual(reconcileRoomSnapshot(votingRoom, next), next)
  }
  const newer = structuredClone(votingRoom)
  newer.revision++
  assert.equal(reconcileRoomSnapshot(votingRoom, newer)?.round?.participants, votingRoom.round!.participants)
  newer.roundId = 'new-round'
  assert.equal(reconcileRoomSnapshot(votingRoom, newer)?.round, newer.round)
})

test('identical results are reused while changed film details and votes reach the results screen', () => {
  const current = structuredClone(votingRoom)
  const round = current.round!
  round.voting = { nextMovieId: null, completed: 1, total: 1 }
  round.participants[0].voteCompleted = true
  round.result = { kind: 'winner', completed: 1, cutoffTied: false, shortlist: [{
    movie: round.movies[0], rank: 1, counts: { watch: 1, maybe: 0, skip: 0, seen: 0 },
    details: [{ name: 'Host', vote: 'watch' }],
  }] }
  assert.equal(reconcileRoomSnapshot(current, structuredClone(current)), current)
  const edited = structuredClone(current)
  edited.round!.movies[0].synopsis = 'Updated'
  assert.deepEqual(reconcileRoomSnapshot(current, edited), edited)
  const changed = structuredClone(current)
  changed.round!.result!.shortlist[0].details[0].name = 'Host 2'
  assert.deepEqual(reconcileRoomSnapshot(current, changed), changed)
})

test('a snapshot 429 blocks direct reads until the deadline but leaves presence independent', async context => {
  context.mock.timers.enable({ apis: ['Date'] })
  const fetch = context.mock.method(globalThis, 'fetch', async () => Response.json(lobby))
  fetch.mock.mockImplementationOnce(async () => new Response(null, {
    status: 429, headers: { 'Retry-After': new Date(60_000).toUTCString() },
  }))
  const limited = (error: unknown) => error instanceof RoomError && error.code === 'RATE_LIMITED' && error.retryAt === 60_000
  await assert.rejects(getRoom(lobby.code, null), limited)
  context.mock.timers.tick(59_999)
  await assert.rejects(getRoom(lobby.code, null), limited)
  assert.equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 204 }))
  await pingRoomPresence(lobby.code, 'a'.repeat(64))
  context.mock.timers.tick(1)
  assert.deepEqual(await getRoom(lobby.code, null), lobby)
  assert.equal(fetch.mock.callCount(), 3)
})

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
  context.after(() => forgetRoomToken(code))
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
  context.after(() => forgetRoomToken(code))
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

test('an interrupted or invalid pending lookup cannot create a second join key', async context => {
  const code = 'pending-lookup'
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const requests: RequestInit[] = []
  context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    requests.push(options)
    if (requests.length === 1) throw new Error('lost response')
    if (path.endsWith('/join')) return Response.json({ room, token: '3'.repeat(64) })
    if (requests.length === 2) return new Response(null, { status: 429 })
    return Response.json({ resumeCode: requests.length === 3 ? 'unrelated' : code })
  })
  await assert.rejects(joinRoomByCode('LOST', 'Anna'), serviceUnavailable)
  await assert.rejects(joinRoom(code, 'Anna'), { code: 'RATE_LIMITED' })
  await assert.rejects(joinRoom(code, 'Anna'), serviceUnavailable)
  assert.deepEqual(await joinRoom(code, 'Anna'), room)
  assert.equal(requests.length, 5)
  for (const request of requests.slice(1, 4)) {
    assert.deepEqual(JSON.parse(String(request.body)), {
      nickname: 'Anna', joinCode: 'LOST', knownRoomCodes: [code], lookupOnly: true,
    })
  }
  const key = (request: RequestInit) => new Headers(request.headers).get('Idempotency-Key')
  assert.equal(key(requests[4]), key(requests[0]))
})

test('a host can return by short code without a second admission or a name change', async context => {
  const room = { ...lobby, joinCode: 'HOST' }
  const token = '1'.repeat(64)
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) => Response.json(room))
  fetch.mock.mockImplementationOnce(async () => Response.json({ room, token }))
  await createRoom()
  assert.deepEqual(await joinRoomByCode('host', 'Other'), room)
  assert.equal(fetch.mock.calls[1].arguments[1]?.method, 'GET')
  assert.equal(readRoomToken(room.code), token)
})

test('a lost resume response or transient read failure keeps the original token and retry key', async context => {
  const code = 'link-only-room', token = 'd'.repeat(64)
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const posts: RequestInit[] = []
  const reads: RequestInit[] = []
  context.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    if (path.endsWith('/join')) return Response.json({ room, token })
    if (path.endsWith('/join-by-code')) {
      posts.push(options)
      if (posts.length === 1) throw new Error('interrupted')
      return Response.json({ resumeCode: code })
    }
    reads.push(options)
    if (reads.length === 1) throw new Error('offline')
    if (reads.length === 2) return Response.json({ code: 'SERVICE_UNAVAILABLE' }, { status: 503 })
    if (reads.length === 3) return new Response(null, { status: 429 })
    return Response.json(room)
  })
  await joinRoom(code, 'Anna')
  for (const error of ['SERVICE_UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED']) {
    await assert.rejects(joinRoomByCode('LINK', 'Other'), { code: error })
    assert.equal(readRoomToken(code), token)
  }
  assert.deepEqual(await joinRoomByCode('LINK', 'Other'), room)
  assert.deepEqual(await joinRoomByCode('LINK', 'Other'), room)
  assert.equal(posts.length, 5)
  assert.equal(new Set(posts.map(post => new Headers(post.headers).get('Idempotency-Key'))).size, 1)
  for (const post of posts) {
    assert.equal(new Headers(post.headers).has('Authorization'), false)
    assert(JSON.parse(String(post.body)).knownRoomCodes.includes(code))
    assert(!String(post.body).includes(token))
  }
  assert.equal(reads.length, 5)
  assert(reads.every(read => new Headers(read.headers).get('Authorization') === `Bearer ${token}`))
})

test('only resumes a submitted room ID and retries a revoked membership once without its stale ID', async context => {
  const code = 'revoked-room', token = 'e'.repeat(64)
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, _options: RequestInit) =>
    Response.json({ room, token: 'f'.repeat(64) }))
  fetch.mock.mockImplementationOnce(async () => Response.json({ room, token }))
  await joinRoom(code, 'Anna')
  fetch.mock.mockImplementationOnce(async () => Response.json({ resumeCode: 'never-submitted' }))
  await assert.rejects(joinRoomByCode('TEST', 'Anna'), serviceUnavailable)
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(readRoomToken(code), token)
  fetch.mock.mockImplementationOnce(async () => Response.json({ resumeCode: code }), 2)
  fetch.mock.mockImplementationOnce(async () => Response.json({ code: 'AUTH_REQUIRED' }, { status: 401 }), 3)
  assert.deepEqual(await joinRoomByCode('TEST', 'Anna'), room)
  assert.equal(fetch.mock.callCount(), 5)
  const retry = JSON.parse(String(fetch.mock.calls[4].arguments[1]?.body))
  assert(!retry.knownRoomCodes?.includes(code))
  assert.equal(readRoomToken(code), 'f'.repeat(64))
})

test('includes at most 64 saved room IDs and prioritizes recently restored legacy sessions', async context => {
  const token = '9'.repeat(64)
  const entries = new Map(Array.from({ length: 70 }, (_, i) => [`ma-nalam-film:room:legacy-${i}`, token]))
  entries.set('ma-nalam-film:room:invalid/id', token)
  entries.set('ma-nalam-film:room:invalid-token', 'bad')
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return entries.size },
    key: (index: number) => [...entries.keys()][index],
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  } })
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const code = 'legacy-69'
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const fetch = context.mock.method(globalThis, 'fetch', async (_path: string, options: RequestInit) =>
    Response.json(options.method === 'GET' ? room : { resumeCode: code }))
  assert.deepEqual(await loadRoomInvite(code), room)
  assert.deepEqual(await joinRoomByCode('SAVE', 'Anna'), room)
  const { knownRoomCodes } = JSON.parse(String(fetch.mock.calls[1].arguments[1]?.body))
  assert.equal(knownRoomCodes.length, 64)
  assert.equal(new Set(knownRoomCodes).size, 64)
  assert.equal(knownRoomCodes[0], code)
  assert(!knownRoomCodes.includes('invalid/id') && !knownRoomCodes.includes('invalid-token'))
  assert.equal(readRoomToken('legacy-68'), token)
})

test('keeps a link session in memory if browser storage becomes unavailable', async context => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const entries = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  } })
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const code = 'memory-only', token = '8'.repeat(64)
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  context.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.endsWith('/join')) return Response.json({ room, token })
    if (path.endsWith('/join-by-code')) return Response.json({ resumeCode: code })
    return Response.json(room)
  })
  await joinRoom(code, 'Anna')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('blocked') } })
  assert.equal(readRoomToken(code), token)
  assert.deepEqual(await joinRoomByCode('KEEP', 'Anna'), room)
})

test('a deleted cached room is forgotten before looking up a reused short code', async context => {
  const code = 'deleted-room', token = '7'.repeat(64)
  const room = { ...lobby, code, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
  const fetch = context.mock.method(globalThis, 'fetch', async () => Response.json({ code: 'ROOM_NOT_FOUND' }, { status: 404 }))
  fetch.mock.mockImplementationOnce(async () => Response.json({ room, token }))
  await joinRoomByCode('GONE', 'Anna')
  await assert.rejects(joinRoomByCode('GONE', 'Anna'), { code: 'ROOM_NOT_FOUND' })
  assert.equal(readRoomToken(code), null)
  assert.equal(fetch.mock.callCount(), 3)
  assert.equal(fetch.mock.calls[2].arguments[0], '/api/rooms/join-by-code')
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
