import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, lstatSync, readlinkSync } from 'node:fs'
import { resolve } from 'node:path'

const git = (...args) => execFileSync('git', args)

function stagedSnapshot() {
  const index = git('ls-files', '--stage', '-z')
  const entries = index.toString('utf8').split('\0').filter(Boolean)
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z')
  if (untracked.length) throw Error('stage or remove untracked verification inputs before commit')
  for (const entry of entries) {
    const match = /^(100644|100755|120000) ([a-f0-9]{40,64}) 0\t(.+)$/s.exec(entry)
    if (!match) throw Error(`unmerged or unsupported index entry: ${entry}`)
    const [, mode, object, path] = match
    const stat = lstatSync(path)
    const link = mode === '120000'
    if (link !== stat.isSymbolicLink() || (!link && !stat.isFile())) throw Error(`staged kind differs from working file: ${path}`)
    if (!link && ((stat.mode & 0o111) !== 0) !== (mode === '100755')) throw Error(`staged executable mode differs from working file: ${path}`)
    const working = link ? Buffer.from(readlinkSync(path)) : readFileSync(path)
    const hash = execFileSync('git', ['hash-object', '--stdin'], { input: working }).toString().trim()
    if (hash !== object) throw Error(`unstaged bytes differ from staged source: ${path}`)
  }
  return index
}

try {
  const root = git('rev-parse', '--show-toplevel').toString().trim()
  if (resolve(root) !== resolve(process.cwd())) throw Error('run commit from repository root')
  const before = stagedSnapshot()
  const result = spawnSync('npm', ['run', 'verify'], { stdio: 'inherit' })
  if (result.error || result.signal || result.status !== 0) throw Error(`npm run verify failed: ${result.error || result.signal || result.status}`)
  const after = stagedSnapshot()
  if (!before.equals(after)) throw Error('index changed during verification')
} catch (error) {
  console.error(`Pre-commit verification rejected: ${error}`)
  process.exitCode = 1
}
