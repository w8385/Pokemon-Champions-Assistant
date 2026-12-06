import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const source = new URL('../../../src/canonical-data/champions/championsUsageTopMoves.json', import.meta.url)
const canonical = JSON.parse(readFileSync(source, 'utf8'))

async function fixture({ fail = false, hold = true } = {}) {
  let release, attempts = 0, mutated = false
  const gate = new Promise(resolve => { release = resolve })
  const server = await createSsrServer({ appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent', plugins: [{
    name: 'hold-real-usage-import', enforce: 'pre',
    async load(id) {
      if (!id.endsWith('/src/canonical-data/champions/championsUsageTopMoves.json')) return
      if (hold) await gate
      if (fail && attempts++ === 0) throw new Error('usage canonical import rejected')
      return readFileSync(source, 'utf8')
    },
    transform(code, id) {
      if (process.env.USAGE_READINESS_MUTANT !== '1' || !id.endsWith('/src/App.tsx')) return
      const hook = 'React.useSyncExternalStore(subscribeUsageTopMoves, getUsageTopMovesSnapshot, () => null)'
      assert.ok(code.includes(hook), 'mutant must target actual App usage subscription')
      mutated = true
      return code.replace(hook, 'getUsageTopMovesSnapshot()')
    },
  }] })
  const data = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
  return { server, data, release, mutated: () => mutated }
}

test('usage cache publishes canonical record once to concurrent awaiters and preserves raw lookup semantics', async () => {
  const { server, data, release } = await fixture()
  try {
    assert.equal(data.getUsageTopMovesSnapshot(), null)
    assert.deepEqual(data.usageTopMovesForKey('garchomp'), [])
    const seen = []
    const stop = data.subscribeUsageTopMoves(() => seen.push(data.getUsageTopMovesSnapshot()))
    const first = data.loadUsageTopMovesByKey(), second = data.loadUsageTopMovesByKey()
    assert.equal(data.getUsageTopMovesSnapshot(), null)
    release()
    const [one, two] = await Promise.all([first, second])
    assert.strictEqual(one, two)
    assert.strictEqual(data.getUsageTopMovesSnapshot(), one)
    assert.deepEqual(seen, [one])
    assert.deepEqual(one.garchomp, canonical.garchomp)
    assert.equal(one.garchomp.moves[0], '지진')
    assert.deepEqual(data.usageTopMovesForKey('garchomp'), canonical.garchomp.moves.slice(0, 10))
    for (const limit of [0, -1, 1, 100]) assert.deepEqual(data.usageTopMovesFromSnapshot(one, 'garchomp', limit), canonical.garchomp.moves.slice(0, limit))
    const copy = data.usageTopMovesForKey('garchomp')
    copy[0] = 'not canonical'
    assert.equal(data.usageTopMovesForKey('garchomp')[0], '지진')
    assert.notStrictEqual(copy, one.garchomp.moves)
    assert.deepEqual(data.usageTopMovesFromSnapshot(null, 'garchomp'), [])
    assert.deepEqual(data.usageTopMovesForKey('missing-key'), [])
    assert.deepEqual(data.usageTopMovesFromSnapshot(one, 'missing-key'), [])
    const late = []
    const stopLate = data.subscribeUsageTopMoves(() => late.push(true))
    assert.strictEqual(data.getUsageTopMovesSnapshot(), one)
    assert.strictEqual(await data.loadUsageTopMovesByKey(), one)
    stop(); stopLate()
    assert.deepEqual(seen, [one]); assert.deepEqual(late, [])
  } finally { release(); await server.close() }
})

test('usage publisher reports a throwing observer without blocking later observers or successful load', async () => {
  const { server, data, release } = await fixture()
  const reports = [], originalError = console.error
  console.error = (...args) => reports.push(args)
  try {
    const failure = new Error('usage observer failure'), calls = []
    data.subscribeUsageTopMoves(() => { calls.push('throw'); throw failure })
    data.subscribeUsageTopMoves(() => calls.push('later'))
    const pending = data.loadUsageTopMovesByKey()
    release()
    const record = await pending
    assert.strictEqual(data.getUsageTopMovesSnapshot(), record)
    assert.deepEqual(calls, ['throw', 'later'])
    assert.equal(reports.length, 1)
    assert.strictEqual(reports[0][1], failure)
    assert.strictEqual(await data.loadUsageTopMovesByKey(), record)
    assert.deepEqual(calls, ['throw', 'later'])
  } finally { console.error = originalError; release(); await server.close() }
})

test('usage publication is finite, skips removed observers, and reentrant loads see the committed record', async () => {
  const { server, data, release } = await fixture()
  try {
    const calls = []
    let reentrant
    data.subscribeUsageTopMoves(() => {
      calls.push('first')
      data.subscribeUsageTopMoves(() => calls.push('added during publication'))
      stopRemoved()
      reentrant = data.loadUsageTopMovesByKey()
    })
    const stopRemoved = data.subscribeUsageTopMoves(() => calls.push('removed during publication'))
    data.subscribeUsageTopMoves(() => calls.push('last'))
    const pending = data.loadUsageTopMovesByKey()
    release()
    const record = await pending
    assert.strictEqual(await reentrant, record)
    assert.deepEqual(calls, ['first', 'last'])
    await data.loadUsageTopMovesByKey()
    assert.deepEqual(calls, ['first', 'last'])
  } finally { release(); await server.close() }
})

test('failed usage import remains null and never publishes', async () => {
  const { server, data, release } = await fixture({ fail: true })
  try {
    const seen = []
    data.subscribeUsageTopMoves(() => seen.push(true))
    const pending = data.loadUsageTopMovesByKey()
    release()
    await assert.rejects(pending, /usage canonical import rejected/)
    assert.equal(data.getUsageTopMovesSnapshot(), null)
    assert.deepEqual(seen, [])
  } finally { release(); await server.close() }
})

test('mounted App replaces Dex top-move dash with real canonical anchors on usage publication alone', async () => {
  const browser = new Window({ url: 'http://localhost/' })
  const routeRestored = new Promise(resolve => browser.addEventListener('hashchange', resolve, { once: true }))
  browser.location.hash = '#/dex?dexTab=pokemon&sel=pokemon%3Agarchomp'
  const globals = Object.fromEntries(['window', 'document', 'localStorage', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, { present: Object.hasOwn(globalThis, key), value: globalThis[key] }]))
  Object.assign(globalThis, { window: browser, document: browser.document, localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const { server, data, release, mutated } = await fixture()
  await Promise.all([data.loadMoveMetaByName(), data.loadDexDescriptions()])
  const usagePending = data.loadUsageTopMovesByKey()
  const App = (await server.ssrLoadModule('/src/App.tsx')).default
  if (process.env.USAGE_READINESS_MUTANT === '1') assert.equal(mutated(), true)
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const originalStore = React.useSyncExternalStore, originalState = React.useState
  const stateSetters = new WeakMap()
  let holdStateUpdates = false, usageNotifications = 0
  React.useState = (...args) => {
    const [value, setter] = originalState(...args)
    if (!stateSetters.has(setter)) stateSetters.set(setter, (...updates) => {
      if (!holdStateUpdates) setter(...updates)
    })
    return [value, stateSetters.get(setter)]
  }
  React.useSyncExternalStore = (subscribe, getSnapshot, getServerSnapshot) => originalStore(
    subscribe === data.subscribeUsageTopMoves
      ? notify => subscribe(() => { usageNotifications++; notify() })
      : subscribe,
    getSnapshot, getServerSnapshot,
  )
  try {
    await routeRestored
    await act(async () => root.render(React.createElement(App)))
    const panel = () => [...host.querySelectorAll('.dex-detail-card .dex-detail-panel')].find(element => element.querySelector('strong')?.textContent === '상위 채용 기술')
    assert.ok(panel(), 'actual selected Pokémon Dex detail panel exists')
    assert.deepEqual([...panel().querySelectorAll('a')].map(anchor => anchor.textContent), [])
    assert.equal(panel().querySelector('.pick-badge')?.textContent, '-')
    assert.equal(data.getUsageTopMovesSnapshot(), null)
    const originalHash = window.location.hash
    holdStateUpdates = true
    release()
    const record = await act(async () => await usagePending)
    const anchors = [...panel().querySelectorAll('a')]
    assert.deepEqual(anchors.map(anchor => anchor.textContent), canonical.garchomp.moves.slice(0, 10))
    assert.ok(anchors.every(anchor => anchor.getAttribute('href')?.startsWith('#/dex?')))
    assert.equal(window.location.hash, originalHash)
    assert.strictEqual(record, data.getUsageTopMovesSnapshot())
    assert.equal(usageNotifications, process.env.USAGE_READINESS_MUTANT === '1' ? 0 : 1)
  } finally {
    await act(async () => { root.unmount(); release(); await usagePending })
    React.useState = originalState
    React.useSyncExternalStore = originalStore
    host.remove(); await server.close(); await browser.happyDOM.abort()
    for (const [key, original] of Object.entries(globals)) {
      if (original.present) globalThis[key] = original.value
      else delete globalThis[key]
    }
  }
})
