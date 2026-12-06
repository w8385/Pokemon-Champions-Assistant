import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSsrServer } from '../../support/ssrServer.mjs'

async function fixture({ fail = false, emptyKey } = {}) {
  let release, reads = 0
  const gate = new Promise(resolve => { release = resolve })
  const server = await createSsrServer({ appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent', plugins: [{
    name: 'hold-real-form-json', enforce: 'pre',
    async load(id) {
      if (!id.endsWith('/src/canonical-data/champions/dexGameLearnsets.json')) return
      reads++
      await gate
      if (fail) throw new Error('held canonical import failed')
      const source = readFileSync(new URL('../../../src/canonical-data/champions/dexGameLearnsets.json', import.meta.url), 'utf8')
      if (!emptyKey) return source
      const data = JSON.parse(source)
      assert.ok(Object.hasOwn(data.forms, emptyKey))
      data.forms[emptyKey].moves = []
      return JSON.stringify(data)
    },
  }] })
  const data = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts')
  return { server, data, release, reads: () => reads }
}

test('exact-key owner is idle without I/O, deduplicates requests and isolates legacy mutable projections', async () => {
  const { server, data, release, reads } = await fixture()
  try {
    const idle = data.getFormLearnsetSnapshot('rotom')
    assert.strictEqual(idle, data.getFormLearnsetSnapshot('rotom'))
    assert.strictEqual(idle, data.getFormLearnsetServerSnapshot('rotom'))
    assert.equal(idle.status, 'idle')
    assert.equal(reads(), 0)
    const notifications = []
    const stop = data.subscribeFormLearnsets(() => notifications.push(data.getFormLearnsetSnapshot('rotom').status))
    const one = data.requestFormLearnset('rotom')
    const two = data.requestFormLearnset('rotom')
    const legacy = data.loadFormLearnset('rotom')
    assert.strictEqual(one, two)
    assert.equal(data.getFormLearnsetSnapshot('rotom').status, 'loading')
    release()
    const result = await one
    const copy = await legacy
    assert.equal(result.status, 'ready-verified')
    assert.equal(result.moves.length, 42)
    assert.equal(result.provenance.date, '2026-09-09')
    assert.strictEqual(data.getFormLearnsetSnapshot('rotom'), result)
    assert.strictEqual(await data.requestFormLearnset('rotom'), result)
    assert.notStrictEqual(copy, result)
    copy.moves[0].name = 'poisoned'
    copy.moveIds.push(-1)
    assert.notEqual((await data.loadFormLearnset('rotom')).moves[0].name, 'poisoned')
    assert.equal(data.getFormLearnsetSnapshot('rotom').moveIds.includes(-1), false)
    assert.deepEqual(notifications, ['loading', 'ready-verified'])
    assert.equal(reads(), 1)
    stop()
  } finally { release(); await server.close() }
})

test('synthetic canonical fixture with an empty recorded move list remains verified rather than missing', async () => {
  const { server, data, release } = await fixture({ emptyKey: 'rotom' })
  try {
    const pending = data.requestFormLearnset('rotom')
    release()
    const result = await pending
    assert.equal(result.status, 'ready-verified')
    assert.deepEqual(result.moves, [])
    assert.deepEqual(result.moveIds, [])
    assert.equal(result.provenance.reason, undefined)
    const legacy = await data.loadFormLearnset('rotom')
    assert.equal(legacy.status, 'ready-verified')
    assert.deepEqual(legacy.moves, [])
  } finally { release(); await server.close() }
})

test('unknown, ambiguous and prototype-like raw keys remain distinct missing results', async () => {
  const { server, data, release } = await fixture()
  try {
    const pending = ['mega-meowstic', ' __proto__ ', '__proto__', 'rotom '].map(key => data.loadFormLearnset(key))
    release()
    const [ambiguous, spaced, proto, trailing] = await Promise.all(pending)
    assert.equal(ambiguous.provenance.reason, 'ambiguous-form')
    for (const missing of [spaced, proto, trailing]) {
      assert.equal(missing.status, 'missing')
      assert.equal(missing.provenance.reason, 'not-recorded')
      assert.deepEqual(missing.moveIds, [])
      assert.equal(Object.hasOwn(missing, 'primaryId'), false)
    }
    assert.equal(data.getFormLearnsetSnapshot('mega-meowstic').status, 'missing')
  } finally { release(); await server.close() }
})

test('failed canonical import publishes error, rejects legacy callers, and does not implicitly retry', async () => {
  const { server, data, release, reads } = await fixture({ fail: true })
  try {
    const pending = data.loadFormLearnset('rotom')
    release()
    await assert.rejects(pending, /held canonical import failed/)
    assert.equal(data.getFormLearnsetSnapshot('rotom').status, 'load-error')
    await assert.rejects(data.loadFormLearnset('rotom'), /held canonical import failed/)
    assert.equal(reads(), 1)
  } finally { release(); await server.close() }
})

test('publication skips unsubscribed listeners, isolates reported throws and finishes reentrant requests', async () => {
  const { server, data, release } = await fixture()
  const reports = [], original = console.error
  console.error = (...args) => reports.push(args)
  try {
    const seen = []
    let reentrant
    const stopFirst = data.subscribeFormLearnsets(() => {
      seen.push('first')
      if (data.getFormLearnsetSnapshot('rotom').status === 'loading') {
        reentrant = data.requestFormLearnset('rotom')
        data.subscribeFormLearnsets(() => seen.push('late'))
        stopRemoved()
      }
      throw new Error('observer throw')
    })
    const stopRemoved = data.subscribeFormLearnsets(() => seen.push('removed'))
    const stopLast = data.subscribeFormLearnsets(() => seen.push('last'))
    const pending = data.requestFormLearnset('rotom')
    assert.strictEqual(reentrant, pending)
    release()
    assert.equal((await pending).status, 'ready-verified')
    assert.deepEqual(seen, ['first', 'last', 'first', 'last', 'late'])
    assert.equal(reports.length, 2)
    assert.match(String(reports[0][0]), /learnset listener/i)
    stopFirst(); stopLast()
  } finally { console.error = original; release(); await server.close() }
})
