import type { Pool, PoolClient } from 'pg'

interface ClientLifetime {
  signal: AbortSignal
  discard: () => void
}

export async function withDatabaseClient<T>(
  pool: Pool, work: (client: PoolClient, lifetime: ClientLifetime) => Promise<T>,
): Promise<T> {
  const client = await pool.connect()
  const lost = new AbortController()
  const onError = (error: Error) => lost.abort(error)
  let discard = false
  let completed = false
  // pg removes the pool's idle error listener while a client is checked out.
  client.on('error', onError)
  try {
    const result = await work(client, { signal: lost.signal, discard: () => { discard = true } })
    lost.signal.throwIfAborted()
    completed = true
    return result
  } finally {
    try {
      client.release(discard || lost.signal.aborted)
    } catch (error) {
      if (completed) throw error
    } finally {
      client.off('error', onError)
    }
  }
}

export function withTransaction<T>(
  pool: Pool, work: (client: PoolClient, rollbackOnly: () => void) => Promise<T>,
): Promise<T> {
  return withDatabaseClient(pool, async (client, { signal, discard }) => {
    async function boundary(command: 'BEGIN' | 'COMMIT' | 'ROLLBACK') {
      signal.throwIfAborted()
      try {
        const result = await client.query(command)
        if (command === 'COMMIT' && result.command === 'ROLLBACK') {
          throw new Error('PostgreSQL reported ROLLBACK instead of COMMIT.')
        }
      } catch (error) {
        discard()
        throw error
      }
      signal.throwIfAborted()
    }

    await boundary('BEGIN')
    let rollback = false
    let result: T
    try {
      result = await work(client, () => { rollback = true })
    } catch (error) {
      await boundary('ROLLBACK').catch(() => {}) // Keep the operation's original failure.
      throw error
    }
    // A failed COMMIT may already have taken effect. Never replay it.
    await boundary(rollback ? 'ROLLBACK' : 'COMMIT')
    return result
  })
}
