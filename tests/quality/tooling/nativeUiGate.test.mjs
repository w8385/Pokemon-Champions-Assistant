import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, existsSync, writeFileSync, readFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateCase, validateReport, validateFixture, connect } from '../../../scripts/quality/native-ui-gate.mjs'
import * as nativeGate from '../../../scripts/quality/native-ui-gate.mjs'

const good = { hash: '#/party', expectedHash: '#/party', ready: true, textLength: 20, missingSelectors: [], viewportWidth: 390, requestedWidth: 390, clientWidth: 390, scrollWidth: 390, semantic: true, interaction: true, runtimeErrors: [], consoleErrors: [], failedAssets: [], unknownRequests: [] }
test('validator rejects route, selector, overflow, runtime exception, and asset faults', () => {
  assert.deepEqual(validateCase(good), [])
  for (const [field, value, category] of [['hash', '#/other', 'route'], ['missingSelectors', ['.missing'], 'selectors'], ['scrollWidth', 391, 'overflow'], ['runtimeErrors', ['boom'], 'runtime'], ['failedAssets', ['/gone.js'], 'assets'], ['unknownRequests', ['https://evil.invalid'], 'network']]) assert.ok(validateCase({ ...good, [field]: value }).includes(category), field)
})
test('invalid browser fails before writing output or touching old report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'native-ui-fail-'))
  try {
    const report = join(dir, 'report.json')
    writeFileSync(report, 'old')
    for (const bin of ['/bin/true', 'relative-chrome']) {
      const result = spawnSync(process.execPath, ['scripts/quality/native-ui-gate.mjs', '--output-dir', join(dir, 'new')], { env: { ...process.env, CHROME_BIN: bin }, encoding: 'utf8' })
      assert.notEqual(result.status, 0)
      assert.equal(existsSync(join(dir, 'new')), false)
    }
    assert.equal(readFileSync(report, 'utf8'), 'old')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('passed report rejects late positive faults and missing observations', () => {
  const rows = ['party', 'matchup', 'calculator', 'sample-builder'].flatMap(id => ['desktop', 'mobile'].map(viewport => {
    const width = viewport === 'desktop' ? 1440 : 390
    return { id, viewport, result: { ...good, runtimeErrors: [], failedAssets: [], unknownRequests: [], viewportWidth: width, requestedWidth: width, clientWidth: width, scrollWidth: width }, errors: [], screenshot: `evidence/${id}-${viewport}.png`, screenshotSha256: 'a'.repeat(64), screenshotDimensions: [width, 2200], screenshotBytes: 100 }
  }))
  const report = { routes: rows, negativeControls: ['route', 'selector', 'overflow', 'window-error', 'local-asset'].map((name, i) => ({ name, pass: true, expectedFailure: ['route', 'selectors', 'overflow', 'runtime', 'assets'][i], observedFailures: [['route'], ['selectors'], ['overflow'], ['runtime'], ['assets']][i] })), unknownRequests: [], replayedResources: [{ phase: 'positive' }], failures: [], cleanup: true, browserExit: { code: 0, signal: null } }
  assert.deepEqual(validateReport(report), [])
  const invalidExits = [{ code: 1, signal: null }, { code: null, signal: 'SIGKILL' }, { code: null, signal: 'SIGTERM' }, undefined]
  assert.deepEqual(invalidExits.map(browserExit => /browser.*exit/.test(validateReport({ ...report, browserExit }).join(' '))), invalidExits.map(() => true))
  assert.match(validateReport({ ...report, replayedResources: [] }).join(' '), /positive.*replay/)
  rows[0].result.runtimeErrors.push('late fault')
  assert.match(validateReport(report).join(' '), /runtime/)
  rows[0].result.runtimeErrors.pop()
  rows[0].result.failedAssets.push('late asset')
  assert.match(validateReport(report).join(' '), /assets/)
  rows.pop()
  assert.match(validateReport(report).join(' '), /eight unique/)
})
test('fixture metadata binds URL status MIME digest length and payload', () => {
  const url = 'https://pokeapi.co/api/v2/pokemon/445'
  const bytes = Buffer.from('{"id":445,"weight":950}')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const entry = { file: `${hash}.json`, sha256: hash, mime: 'application/json', sourceStatus: 200, sourceUrl: url, bytes: bytes.length }
  assert.equal(validateFixture(url, entry, bytes), true)
  for (const change of [{ sourceStatus: 404 }, { sourceUrl: url + '/' }, { mime: 'image/png' }, { bytes: 1 }, { sha256: 'b'.repeat(64) }, { file: '../bad.json' }]) assert.throws(() => validateFixture(url, { ...entry, ...change }, bytes))
})
test('CDP unit transport rejects pending commands on disconnect and deadline', async () => {
  class FakeSocket extends EventTarget { constructor() { super(); this.readyState = 1; queueMicrotask(() => this.dispatchEvent(new Event('open'))) } send() {} close() { this.dispatchEvent(new Event('close')) } }
  const cdp = connect('ws://unit-only', { Socket: FakeSocket, timeoutMs: 25 })
  await cdp.ready
  await assert.rejects(cdp.send('NeverReplies'), /deadline/)
  const pending = cdp.send('Disconnects')
  await Promise.resolve()
  cdp.close()
  await assert.rejects(pending, /closed/)
})

test('CDP opening deadlines close the underlying unit transport', async () => {
  class NeverOpens extends EventTarget {
    static instance
    constructor() { super(); this.readyState = 0; this.wasClosed = false; NeverOpens.instance = this }
    close() { this.wasClosed = true; this.readyState = 3; this.dispatchEvent(new Event('close')) }
  }
  const cdp = connect('ws://unit-only', { Socket: NeverOpens, timeoutMs: 25 })
  await assert.rejects(cdp.ready, /deadline/)
  assert.equal(NeverOpens.instance.wasClosed, true)
})

test('artifact output paths reject symlinked repository parents', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'native-ui-path-'))
  const repository = join(dir, 'repository')
  const alias = join(dir, 'alias')
  try {
    mkdirSync(repository)
    symlinkSync(repository, alias, 'dir')
    assert.equal(typeof nativeGate.validateOutputDirectory, 'function')
    await assert.rejects(nativeGate.validateOutputDirectory(join(alias, 'new'), repository), /outside repository/)
    await assert.rejects(nativeGate.validateOutputDirectory(join(repository, 'new'), repository), /outside repository/)
    await assert.rejects(nativeGate.validateOutputDirectory(repository, repository), /outside repository/)
    assert.equal(await nativeGate.validateOutputDirectory(join(dir, 'new'), repository), join(dir, 'new'))
    assert.equal(existsSync(join(repository, 'new')), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
