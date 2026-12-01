import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type EmbeddedPostgres from 'embedded-postgres'

export async function stopTestPostgres(cluster: EmbeddedPostgres | undefined, workingDir: string | undefined) {
  if (!workingDir) return
  const directory = resolve(workingDir)
  if (dirname(directory) !== resolve(tmpdir())) throw new Error('Test database directory must be inside the temporary folder')

  if (cluster) {
    if (process.platform === 'win32') {
      const data = join(directory, 'data')
      if (existsSync(join(data, 'postmaster.pid'))) {
        const { pg_ctl } = await import('@embedded-postgres/windows-x64')
        execFileSync(pg_ctl, ['stop', '-D', data, '-m', 'fast', '-W'])
      }
    } else {
      await cluster.stop()
    }
  }
  await rm(directory, { recursive: true, force: true, maxRetries: 5 })
}
