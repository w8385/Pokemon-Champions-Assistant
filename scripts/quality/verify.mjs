import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, writeFile, lstat, readlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromeBinary, validateReport } from './native-ui-gate.mjs'
import { runOwned, validateArtifactDirectory } from './verify-process.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const npm = ['npm', 'run']
const plans = [
  ['lint', [...npm, 'lint'], 180000],
  ['typecheck', [...npm, 'typecheck'], 120000],
  ['typecheck-python', [...npm, 'typecheck:python'], 120000],
  ['python-unittest', ['.venv/bin/python', '-B', '-m', 'unittest', 'discover', '-s', 'tests/quality/tooling', '-p', 'test_*.py', '-v'], 120000],
  ['test-all', [...npm, 'test:all'], 300000],
  ['damage-parity', [...npm, 'check:damage-parity'], 120000],
  ['move-meta-check', ['node', 'scripts/generators/build-champions-move-meta.mjs', '--offline', '--check'], 120000],
  ['item-description-check', ['.venv/bin/python', 'scripts/generators/build_item_descriptions.py', '--check'], 120000],
  ['build', [...npm, 'build'], 180000],
  ['ui-consistency', [...npm, 'check:ui-consistency'], 180000],
]

async function treeDigest(path) {
  const entries = []
  async function walk(dir) {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, entry.name)
      if (entry.isDirectory()) await walk(p)
      else if (entry.isFile()) entries.push([p.slice(path.length + 1), hash(await readFile(p))])
      else throw Error(`unexpected dist entry: ${p}`)
    }
  }
  await walk(path)
  return hash(JSON.stringify(entries))
}

async function sourceSnapshot() {
  const index = git('ls-files', '--stage')
  const files = [...new Set(git('ls-files', '--cached', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean))].sort()
  const working = {}
  for (const file of files) {
    const path = join(root, file)
    const stat = await lstat(path)
    if (!stat.isFile() && !stat.isSymbolicLink()) throw Error(`unsupported repository input ${file}; use regular files or explicit symlinks`)
    working[file] = { sha256: hash(stat.isSymbolicLink() ? await readlink(path) : await readFile(path)), mode: stat.mode & 0o777, kind: stat.isSymbolicLink() ? 'symlink' : 'file' }
  }
  return { indexSha256: hash(index), workingSha256: hash(JSON.stringify(working)), head: git('rev-parse', 'HEAD').trim(), inputFiles: files.length }
}

async function main() {
  const report = { status: 'incomplete', stages: plans.map(([name, command]) => ({ name, command, status: 'not-run' })), native: { status: 'not-run' }, runtime: {}, sourceBefore: null, sourceAfter: null }
  let out
  try {
    if (Number(process.versions.node.split('.')[0]) !== 22) throw Error(`Node 22 required; got ${process.version}`)
    const requested = process.env.VERIFY_ARTIFACT_DIR
    if (requested) {
      if (!requested.startsWith('/')) throw Error('VERIFY_ARTIFACT_DIR must be absolute')
      out = await validateArtifactDirectory(requested, root)
      await mkdir(out, { recursive: false, mode: 0o700 })
    } else {
      const base = tmpdir()
      await validateArtifactDirectory(join(base, `pca-verify-${randomUUID()}`), root)
      out = await mkdtemp(join(base, 'pca-verify-'))
    }
    report.artifactDirectory = out
    await mkdir(join(out, 'evidence'), { mode: 0o700 })
    const required = ['.venv/bin/python', '.venv/bin/ruff', '.venv/bin/pyright', 'node_modules/.bin/eslint', 'node_modules/.bin/tsc', 'node_modules/.bin/vite']
    for (const path of required) if (!existsSync(join(root, path))) throw Error(`missing prerequisite ${path}; provision toolchain before verification`)
    const chrome = await chromeBinary()
    report.runtime = { node: process.version, python: execFileSync(join(root, '.venv/bin/python'), ['--version'], { encoding: 'utf8' }).trim(), chrome: chrome.version, chromeSha256: hash(await readFile(chrome.bin)), chromeExecutable: chrome.bin }
    report.sourceBefore = await sourceSnapshot()
    report.inputHashes = Object.fromEntries(await Promise.all(['package.json', 'scripts/quality/verify.mjs', 'scripts/quality/verify-process.mjs', 'scripts/quality/native-ui-gate.mjs', 'scripts/quality/chrome-pin.json', 'tests/fixtures/test-inventory.json', 'tests/fixtures/native-ui/manifest.json'].map(async p => [p, hash(await readFile(join(root, p)))])))
    const nativeDir = join(out, 'evidence', 'native')
    const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CHROME_BIN: chrome.bin, PCA_VERIFY_OWNED_GROUP: '1', NATIVE_UI_ARTIFACT_DIR: nativeDir }
    for (const [index, stage] of report.stages.entries()) {
      if (stage.name === 'ui-consistency') report.distBeforeNativeSha256 = await treeDigest(join(root, 'dist'))
      const name = `${String(index + 1).padStart(2, '0')}-${stage.name}`
      const result = await runOwned(stage.command, { cwd: root, env, timeoutMs: plans[index][2], stdout: join(out, `${name}.stdout.log`), stderr: join(out, `${name}.stderr.log`) })
      Object.assign(stage, result, { stdout: `${name}.stdout.log`, stderr: `${name}.stderr.log` })
      if (result.status !== 'passed') throw Error(`${stage.name}: ${result.status}; see ${name} logs`)
    }
    report.native = { status: 'passed', command: plans.at(-1)[1], stdout: '10-ui-consistency.stdout.log', stderr: '10-ui-consistency.stderr.log', report: join(nativeDir, 'report.json') }
    const native = JSON.parse(await readFile(join(nativeDir, 'report.json'), 'utf8'))
    const bad = validateReport(native)
    if (native.status !== 'passed' || bad.length || native.routes.length !== 8 || Object.keys(JSON.parse(await readFile(join(root, 'tests/fixtures/native-ui/manifest.json')))).length !== 13) throw Error(`native report invalid: ${bad.join('; ')}`)
    for (const row of native.routes) {
      const bytes = await readFile(join(nativeDir, row.screenshot))
      if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) || bytes.readUInt32BE(16) !== row.screenshotDimensions[0] || bytes.readUInt32BE(20) !== row.screenshotDimensions[1] || bytes.length !== row.screenshotBytes || hash(bytes) !== row.screenshotSha256) throw Error(`invalid native PNG ${row.screenshot}`)
    }
    const positive = new Set(native.replayedResources.filter(row => row.phase === 'positive').map(row => row.url))
    if (positive.size !== 13) throw Error(`expected 13 positive fixture URLs; got ${positive.size}`)
    report.native.summary = { routes: 8, pngs: 8, negativeControls: native.negativeControls.length, positiveUrls: positive.size, browserExit: native.browserExit, cleanup: native.cleanup }
    report.distAfterNativeSha256 = await treeDigest(join(root, 'dist'))
    if (report.distBeforeNativeSha256 !== report.distAfterNativeSha256) throw Error('native mutated built dist')
    report.sourceAfter = await sourceSnapshot()
    if (JSON.stringify(report.sourceBefore) !== JSON.stringify(report.sourceAfter)) throw Error('tracked source/index changed during verify')
    report.status = 'passed'
  } catch (error) { report.error = String(error); process.exitCode = 1 }
  finally {
    if (out) {
      if (!report.sourceAfter && report.sourceBefore) report.sourceAfter = await sourceSnapshot().catch(error => ({ error: String(error) }))
      if (report.sourceBefore && JSON.stringify(report.sourceBefore) !== JSON.stringify(report.sourceAfter)) { report.status = 'incomplete'; report.error = `${report.error || ''}; tracked source/index changed`; process.exitCode = 1 }
      await writeFile(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' })
      await writeFile(join(out, 'report.md'), `# Verify\n\nStatus: ${report.status}\n\n${report.stages.map(s => `- ${s.name}: ${s.status}${s.durationMs ? ` (${s.durationMs} ms)` : ''}`).join('\n')}\n- native: ${report.native.status}\n\n${report.error || 'All gates passed.'}\n`, { flag: 'wx' })
      console.log(`Verify ${report.status}: ${out}`)
    }
    if (report.error) console.error(report.error)
  }
}

await main()
