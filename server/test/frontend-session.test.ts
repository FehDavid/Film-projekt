import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beginVoting, loadSession, newSession, saveSession } from '../../src/session.js'

function mockSessionStorage() {
  const data = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } })
  return function restore() {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
}

test('discard a saved voting session that has no films left to display', context => {
  context.after(mockSessionStorage())
  saveSession({ ...newSession(), stage: 'voting' })
  assert.equal(loadSession(), null)
})

test('resume a saved fallback round without newer optional metadata', async context => {
  context.after(mockSessionStorage())
  const initial = newSession()
  initial.preference = { genres: ['comedy'], familiarity: 'any' }
  const round = await beginVoting(initial)
  const { metadata: _metadata, ...saved } = { ...round, ballots: { [round.movies[0].id]: 'watch' as const } }
  saveSession(saved)
  assert.deepEqual(loadSession(), saved)
})
