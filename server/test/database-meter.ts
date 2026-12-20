import assert from 'node:assert/strict'
import { Socket } from 'node:net'
import type { Pool } from 'pg'

// The fixture is private to this process. Only the serial tests use this connection.
// Socket counters measure real PostgreSQL protocol traffic, excluding startup and TCP overhead.
export async function meter(pool: Pool) {
  const client = await pool.connect()
  const { connection } = client
  assert(connection.stream instanceof Socket && connection.stream.remoteAddress === '127.0.0.1')
  const socket = connection.stream
  let dbMs = 0, sql = 0, start = 0, reads = 0, catalogMs = 0, catalogBytes = 0, catalogRows = 0
  let catalog = false, catalogQueries = 0
  let roomLock = false, endTransaction = false, lockedAt: number | undefined
  let lockWaitMs = 0, lockHeldMs = 0
  const original = client.query
  client.query = new Proxy(original, {
    apply(target, receiver, args) {
      start = performance.now()
      reads = socket.bytesRead
      const text = typeof args[0] === 'string' ? args[0] : args[0]?.text ?? ''
      catalog = text.includes("'' AS synopsis")
      roomLock = /FROM\s+film_app\.rooms\b/i.test(text) && /\bFOR UPDATE\b/i.test(text)
      endTransaction = /^(COMMIT|ROLLBACK)\b/i.test(text)
      return Reflect.apply(target, receiver, args)
    },
  })
  function complete() {
    sql++
    const now = performance.now()
    const elapsed = now - start
    dbMs += elapsed
    // Client-side estimates include query execution and transport to ReadyForQuery.
    if (roomLock && lockedAt === undefined) {
      lockWaitMs += elapsed
      lockedAt = now
    } else if (endTransaction && lockedAt !== undefined) {
      lockHeldMs += now - lockedAt
      lockedAt = undefined
    }
    if (catalog) {
      catalogQueries++
      catalogMs += elapsed
      catalogBytes += socket.bytesRead - reads
    }
  }
  function countRows() { if (catalog) catalogRows++ }
  connection.on('readyForQuery', complete)
  connection.on('dataRow', countRows)
  client.release()
  return {
    read() {
      assert.equal(pool.totalCount, 1, 'Serial measurement requires a single PostgreSQL connection')
      assert(!socket.destroyed)
      return { dbMs, sql, dbInBytes: socket.bytesRead, dbOutBytes: socket.bytesWritten,
        lockWaitMs, lockHeldMs, catalogMs, catalogBytes, catalogRows, catalogQueries }
    },
    stop() {
      client.query = original
      connection.off('readyForQuery', complete)
      connection.off('dataRow', countRows)
    },
  }
}
