import assert from 'node:assert/strict'
import test from 'node:test'

test('normalizes supported ReelDB genres and validates runtime minutes independently', async () => {
  const { readCatalogEvidence } = await import('../src/movie-catalog-quality.js')
  assert.deepEqual(readCatalogEvidence([' Animation ', 'Sci-Fi', 'Science Fiction', 'Drama', 'TV Movie'], 112), {
    genres: ['scifi', 'drama', 'animation'], duration: 112,
  })
  for (const runtime of [0, -1, 2.5, Infinity, 1441, '112 min', null]) {
    assert.deepEqual(readCatalogEvidence(['Crime'], runtime), { genres: ['crime'], duration: null })
  }
  assert.deepEqual(readCatalogEvidence(['__proto__', 'TV Movie', 5], 98), { genres: null, duration: 98 })
})
