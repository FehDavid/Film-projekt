import { spawnSync } from 'node:child_process'
import { existsSync, globSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

function catalogEnvironment() {
  const { FILMEST_ROUND_BASELINE: baseline, FILMEST_ROUND_RELEASE: release } = process.env
  const source = baseline ?? 'outputs/catalog-5000/source.json'
  const selection = release ?? 'outputs/catalog-5000/release.json'
  const missing = [source, selection, join(dirname(selection), 'review.json')].filter(file => !existsSync(file))
  if (missing.length) {
    const message = `Hiányzó katalógusfájlok: ${missing.join(', ')}`
    if (baseline !== undefined || release !== undefined) throw new Error(message)
    console.log(message)
    console.log('Generált katalógussal futtatjuk a köröket. A mentést igénylő teszteket a skipped sor összesíti.')
    return {}
  }
  console.log('Mentett katalógusok:', source, selection)
  return { FILMEST_ROUND_BASELINE: source, FILMEST_ROUND_RELEASE: selection }
}

function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = 1
}

const typescript = globSync('server/test/**/*.test.ts').sort()
const python = globSync('server/test/**/*.test.py').sort()
if (!typescript.length || !python.length) throw new Error('Hiányzó TypeScript- vagy Python-tesztfájlok.')

console.log(`Tesztfájlok: ${typescript.length} TypeScript, ${python.length} Python`)
run(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', '--test-reporter=spec', ...typescript], {
  ...process.env, ...catalogEnvironment(), TSX_TSCONFIG_PATH: resolve('server/tsconfig.json'),
})
for (const file of python) {
  run(process.platform === 'win32' ? 'python' : 'python3', ['-X', 'utf8', '-B', file])
}
