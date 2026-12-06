import { lstat, open, readFile, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { makePool } from '../src/database.js'
import { applyMissingMovieMetadata, MovieMetadataFillError, previewMissingMovieMetadata } from '../src/movie-metadata-fill.js'

const defaultIds = ['tt1113829', 'tt0317731', 'tt1673431']

async function writePreview<T>(path: string, prepare: () => Promise<T>): Promise<T> {
  const output = resolve(path)
  const file = await open(output, 'wx')
  try {
    const created = await file.stat({ bigint: true })
    try {
      const preview = await prepare()
      await file.writeFile(JSON.stringify(preview, null, 2), 'utf8')
      await file.sync()
      return preview
    } catch (error) {
      // Remove only the untouched file opened by this invocation, when we can verify its identity.
      const current = await lstat(output, { bigint: true }).catch(() => undefined)
      if (current?.isFile() && current.size === 0n && created.ino !== 0n
        && current.dev === created.dev && current.ino === created.ino) {
        await unlink(output).catch(() => {})
      }
      throw error
    }
  } finally {
    await file.close()
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    'dry-run': { type: 'boolean' }, input: { type: 'string' }, output: { type: 'string' }, backup: { type: 'string' },
    imdb: { type: 'string', multiple: true },
  } })
  const previewOnly = Boolean(values['dry-run'])
  if (previewOnly ? !values.output || values.input || values.backup
    : !values.input || !values.backup || values.output || values.imdb) {
    throw new MovieMetadataFillError('Use --dry-run --output <new-file> [--imdb <ID> …] or --input <preview> --backup <new-file>.')
  }
  const connection = previewOnly ? 'DATABASE_URL' : 'MIGRATION_DATABASE_URL'
  const url = process.env[connection]
  if (!url) throw new MovieMetadataFillError(`Configure ${connection} in server/.env.`)
  const save = (path: string, data: unknown) =>
    writeFile(path, JSON.stringify(data, null, 2), { flag: 'wx', encoding: 'utf8', flush: true })
  const pool = makePool(url, connection)
  try {
    if (previewOnly) {
      const apiKey = process.env.REELDB_API_KEY?.trim()
      if (!apiKey) throw new MovieMetadataFillError('Configure REELDB_API_KEY in server/.env.')
      const preview = await writePreview(values.output!, () => previewMissingMovieMetadata(pool, values.imdb ?? defaultIds, apiKey))
      console.log(JSON.stringify({ checked: preview.entries.length, outcomes: preview.entries.map(({ imdbId, outcome, httpStatus, waitMs }) =>
        ({ imdbId, outcome, httpStatus, waitMs })) }))
    } else {
      const preview: unknown = JSON.parse(await readFile(values.input!, 'utf8'))
      const result = await applyMissingMovieMetadata(pool, preview, rows =>
        save(values.backup!, { capturedAt: new Date().toISOString(), rows }))
      console.log(JSON.stringify(result))
    }
  } finally {
    await pool.end()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof MovieMetadataFillError ? error.message
    : 'Metadata operation failed. Check the preview and output files, options, database connection and migrations.')
  process.exitCode = 1
})
