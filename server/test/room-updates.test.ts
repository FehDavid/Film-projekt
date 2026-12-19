import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { RoomSnapshot } from '../../shared/rooms.js'
import { subscribeRoomUpdates } from '../../src/room-updates.js'

const code = 'test-room'
const token = 'a'.repeat(64)
const host = { id: 'a4a7c3d5-5690-4d46-bc81-43545201c316', nickname: 'Host', role: 'host' } as const

class TestSocket extends EventEmitter {
  active = false
  connected = false

  connect() {
    this.active = true
    this.connected = true
    this.emit('connect')
  }

  disconnect() {
    this.active = false
    this.connected = false
    this.emit('disconnect')
  }
}

function setup(context: TestContext, auth: string | null) {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const document = Object.assign(new EventTarget(), { hidden: false })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document })
  const socket = new TestSocket()
  const state = { applied: 2, revision: 2, reads: 0, saving: false, holdNextRead: false, sources: [] as string[] }
  let finishRead: (() => void) | undefined
  context.mock.method(globalThis, 'fetch', async (path: string) => {
    if (path.endsWith('/presence')) return new Response(null, { status: 204 })
    state.reads++
    const snapshot: RoomSnapshot = { code, stage: 'lobby', revision: state.revision,
      participants: auth ? [host] : [], viewer: auth ? host : null,
      roundId: null, round: null, inviteUrl: `http://127.0.0.1:5173/?room=${code}` }
    if (state.holdNextRead) {
      state.holdNextRead = false
      await new Promise<void>(resolve => { finishRead = resolve })
    }
    return Response.json(snapshot)
  })
  const subscription = subscribeRoomUpdates(code, auth, {
    getRevision: () => state.applied,
    isSaving: () => state.saving,
    onSnapshot: (snapshot, source) => {
      state.applied = snapshot.revision
      state.sources.push(source)
    },
    onTerminal: error => assert.fail(error),
    onHttpUnavailable: () => {},
    onLiveUnavailable: () => {},
  }, async () => socket)
  context.after(() => {
    subscription.stop()
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  return { state, socket, subscription, releaseRead: () => finishRead?.() }
}

test('keeps the initial unauthenticated snapshot until the first polling tick', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const { state } = setup(context, null)
  assert.equal(state.reads, 0)
  context.mock.timers.tick(2500)
  await setImmediate()
  assert.equal(state.reads, 1)
})

test('waits for the mutation result before fetching its announced revision', async context => {
  const { state, socket, subscription } = setup(context, token)
  await setImmediate()
  assert.equal(state.reads, 1)

  state.saving = true
  socket.emit('room:changed', { revision: 3 })
  await setImmediate()
  assert.equal(state.reads, 1)

  state.saving = false
  state.applied = 3
  subscription.flushChanges()
  await setImmediate()
  assert.equal(state.reads, 1)

  state.revision = 5
  socket.emit('room:changed', { revision: 4 })
  socket.emit('room:changed', { revision: 5 })
  await setImmediate()
  assert.equal(state.applied, 5)
  assert.equal(state.reads, 2)
})

test('reads after a socket reconnect even without a newer announced revision', async context => {
  const { state, socket } = setup(context, token)
  await setImmediate()
  assert.equal(state.reads, 1)
  socket.disconnect()
  await setImmediate()
  assert.equal(state.reads, 2)

  state.revision = 3
  socket.connect()
  await setImmediate()
  assert.equal(state.applied, 3)
  assert.equal(state.reads, 3)
  assert.deepEqual(state.sources, ['restore', 'restore', 'restore'])
  state.revision = 4
  socket.emit('room:changed', { revision: 4 })
  await setImmediate()
  assert.equal(state.sources.at(-1), 'live')
})

test('fetches a newer revision announced while an earlier snapshot is in flight', async context => {
  const { state, socket, releaseRead } = setup(context, token)
  await setImmediate()
  state.holdNextRead = true
  state.revision = 3
  socket.emit('room:changed', { revision: 3 })
  assert.equal(state.reads, 2)

  state.revision = 4
  socket.emit('room:changed', { revision: 4 })
  assert.equal(state.reads, 2)
  releaseRead()
  await setImmediate()
  assert.equal(state.applied, 4)
  assert.equal(state.reads, 3)
})

test('treats both an interrupted read and its queued reconnect snapshot as restored', async context => {
  const { state, socket, releaseRead } = setup(context, token)
  await setImmediate()
  state.holdNextRead = true
  state.revision = 3
  socket.emit('room:changed', { revision: 3 })
  socket.disconnect()
  state.revision = 4
  socket.connect()
  releaseRead()
  await setImmediate()
  assert.equal(state.applied, 4)
  assert.deepEqual(state.sources, ['restore', 'restore', 'restore'])
})
