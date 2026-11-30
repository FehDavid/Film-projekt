import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rmdir } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { getGeminiQuotaWait, recordGeminiSynopsisRequest } from '../src/gemini-synopsis-quota.js'

let cluster: EmbeddedPostgres | undefined
let workingDir: string | undefined
let owner: Pool
let runtime: Pool
let runtimeUrl: string

before(async () => {
  const socket = createServer()
  await new Promise<void>((resolve, reject) => socket.once('error', reject).listen(0, '127.0.0.1', resolve))
  const address = socket.address()
  assert(address && typeof address === 'object')
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
  workingDir = await mkdtemp(join(tmpdir(), 'film-gemini-quota-'))
  const databaseDir = join(workingDir, 'data')
  const password = randomBytes(32).toString('hex')
  const runtimePassword = randomBytes(32).toString('hex')
  const port = address.port
  cluster = new EmbeddedPostgres({ databaseDir, port, password, persistent: false,
    autoRehydrateSymlinks: true, initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog: () => {} })
  await cluster.initialise()
  await cluster.start()
  owner = new Pool({ connectionString: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres` })
  await owner.query(`CREATE SCHEMA film_app; CREATE ROLE film_app_runtime WITH LOGIN PASSWORD '${runtimePassword}';
    GRANT USAGE ON SCHEMA film_app TO film_app_runtime`)
  await owner.query(await readFile(new URL('../migrations/011_gemini_synopsis_quota.sql', import.meta.url), 'utf8'))
  runtimeUrl = `postgresql://film_app_runtime:${runtimePassword}@127.0.0.1:${port}/postgres`
  runtime = new Pool({ connectionString: runtimeUrl })
})

beforeEach(async () => {
  await owner.query('TRUNCATE film_app.gemini_synopsis_requests')
})

after(async () => {
  await runtime?.end()
  await owner?.end()
  if (cluster) {
    const stopped = cluster.stop()
    if (process.platform === 'win32' && workingDir) {
      const { pg_ctl } = await import('@embedded-postgres/windows-x64')
      try {
        execFileSync(pg_ctl, ['stop', '-D', join(workingDir, 'data'), '-m', 'fast', '-W'])
      } catch (error) {
        if (!String((error as { stderr?: Buffer }).stderr).includes('does not exist')) throw error
      }
    }
    await stopped
  }
  if (workingDir) await rmdir(workingDir).catch(() => {})
})

test('keeps a rolling minute limit across worker connections', async () => {
  const quota = { requestsPerMinute: 1, requestsPerDay: 10 }
  await owner.query("INSERT INTO film_app.gemini_synopsis_requests VALUES (now() - interval '61 seconds')")
  assert.equal(await getGeminiQuotaWait(runtime, quota), 0)
  await recordGeminiSynopsisRequest(runtime)

  const restartedWorker = new Pool({ connectionString: runtimeUrl })
  try {
    const wait = await getGeminiQuotaWait(restartedWorker, quota)
    assert(wait > 55_000 && wait <= 60_000, `rolling minute wait was ${wait} ms`)
  } finally {
    await restartedWorker.end()
  }
})

test('waits until the next Pacific midnight if draft and verification will not both fit', async () => {
  const quota = { requestsPerMinute: 10, requestsPerDay: 2 }
  await recordGeminiSynopsisRequest(runtime)
  assert.equal(await getGeminiQuotaWait(runtime, quota), 0)

  const pacificDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric',
  })
  const before = Date.now()
  const wait = await getGeminiQuotaWait(runtime, quota, 2)
  const after = Date.now()
  assert(wait > 0 && wait <= 25 * 60 * 60 * 1000)
  assert.equal(pacificDate.format(before + wait - 1000), pacificDate.format(before))
  assert.notEqual(pacificDate.format(after + wait + 1000), pacificDate.format(before))
})

test('drops stale usage without removing active requests', async () => {
  await owner.query("INSERT INTO film_app.gemini_synopsis_requests VALUES (now() - interval '73 hours'), (now())")
  await recordGeminiSynopsisRequest(runtime)
  const { rows: [result] } = await owner.query<{ active: number; total: number }>(`
    SELECT count(*) FILTER (WHERE requested_at > now() - interval '1 minute')::int AS active,
      count(*)::int AS total FROM film_app.gemini_synopsis_requests`)
  assert.deepEqual(result, { active: 2, total: 2 })
})
