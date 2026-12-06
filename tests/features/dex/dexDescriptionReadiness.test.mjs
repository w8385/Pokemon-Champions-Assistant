import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const canonical = JSON.parse(readFileSync(new URL('../../../src/canonical-data/dex/dexDescriptions.json', import.meta.url), 'utf8'))
const move = '10만볼트', ability = 'adaptability', item = 'おうじゃのしるし'

async function fixture({ fail = false, holdUsage = false } = {}) {
  let release, releaseUsage, attempts = 0, mutated = false
  const gate = new Promise(resolve => { release = resolve })
  const usageGate = new Promise(resolve => { releaseUsage = resolve })
  const server = await createSsrServer({ appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent', plugins: [{
    name: 'hold-real-canonical-imports', enforce: 'pre',
    async load(id) {
      if (id.endsWith('/src/canonical-data/champions/championsUsageTopMoves.json') && holdUsage) {
        await usageGate
        return readFileSync(new URL('../../../src/canonical-data/champions/championsUsageTopMoves.json', import.meta.url), 'utf8')
      }
      if (!id.endsWith('/src/canonical-data/dex/dexDescriptions.json')) return
      await gate
      if (fail && attempts++ === 0) throw new Error('fixture import rejected')
      return readFileSync(new URL('../../../src/canonical-data/dex/dexDescriptions.json', import.meta.url), 'utf8')
    },
    transform(source, id) {
      if (process.env.DEX_READINESS_MUTANT !== '1' || !id.endsWith('/src/App.tsx')) return
      const hook = 'React.useSyncExternalStore(subscribeDexDescriptions, getDexDescriptionsReady, () => false)'
      assert.ok(source.includes(hook), 'mutant must target the actual App subscription')
      mutated = true
      return source.replace(hook, 'getDexDescriptionsReady()')
    },
  }] })
  const data = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
  return { server, data, release, releaseUsage, mutated: () => mutated }
}

test('canonical description cache publishes one readiness transition under concurrent callers, retains identity, and unsubscribes', async () => {
  const { server, data, release } = await fixture()
  try {
    assert.equal(data.getDexDescriptionsReady(), false)
    assert.equal(data.moveDescriptionFor(move), null)
    assert.equal(data.abilityDescriptionFor(ability), null)
    assert.equal(data.itemDescriptionFor(item), null)
    const seen = []
    const unsubscribe = data.subscribeDexDescriptions(() => seen.push(data.getDexDescriptionsReady()))
    const results = [data.loadDexDescriptions(), data.loadDexDescriptions()]
    await Promise.all([data.loadMoveMetaByName(), data.loadUsageTopMovesByKey()])
    assert.deepEqual(seen, [], 'other catalog loader phases cannot publish description readiness')
    assert.equal(data.getDexDescriptionsReady(), false)
    release()
    const [first, second] = await Promise.all(results)
    assert.strictEqual(first, second)
    assert.strictEqual(data.getDexDescriptionsSync(), first)
    assert.deepEqual(seen, [true])
    assert.equal(data.getDexDescriptionsReady(), true)
    assert.deepEqual(data.moveDescriptionFor(move), canonical.moves[move])
    assert.deepEqual(data.abilityDescriptionFor(ability), canonical.abilities[ability])
    assert.deepEqual(data.itemDescriptionFor(item), canonical.items[item])
    assert.strictEqual(await data.loadDexDescriptions(), first)
    const late = []
    const stopLate = data.subscribeDexDescriptions(() => late.push(true))
    assert.equal(data.getDexDescriptionsReady(), true, 'late subscribers read the existing snapshot')
    unsubscribe(); stopLate()
    await data.loadDexDescriptions()
    assert.deepEqual(seen, [true]); assert.deepEqual(late, [])
  } finally { release(); await server.close() }
})

test('a failing readiness subscriber is reported without rejecting canonical loading or suppressing peers', async () => {
  const { server, data, release } = await fixture()
  const reports = [], originalError = console.error
  console.error = (...args) => reports.push(args)
  try {
    const failure = new Error('subscriber failure'), calls = []
    const stopBad = data.subscribeDexDescriptions(() => { calls.push('bad'); throw failure })
    const stopGood = data.subscribeDexDescriptions(() => calls.push('good'))
    const pending = data.loadDexDescriptions()
    release()
    const bundle = await pending
    assert.strictEqual(bundle, data.getDexDescriptionsSync())
    assert.equal(data.getDexDescriptionsReady(), true)
    assert.deepEqual(calls, ['bad', 'good'])
    assert.equal(reports.length, 1)
    assert.match(String(reports[0][0]), /readiness listener/i)
    assert.strictEqual(reports[0][1], failure)
    assert.strictEqual(await data.loadDexDescriptions(), bundle)
    assert.deepEqual(calls, ['bad', 'good'], 'cached loads cannot publish again')
    stopBad(); stopGood()
  } finally { console.error = originalError; release(); await server.close() }
})

test('readiness publication has a finite snapshot and skips subscribers removed before their turn', async () => {
  const { server, data, release } = await fixture()
  try {
    const calls = []
    let reentrant
    data.subscribeDexDescriptions(() => {
      calls.push('first')
      data.subscribeDexDescriptions(() => calls.push('added during publication'))
      stopRemoved()
      reentrant = data.loadDexDescriptions()
    })
    const stopRemoved = data.subscribeDexDescriptions(() => calls.push('removed during publication'))
    data.subscribeDexDescriptions(() => calls.push('last'))
    const pending = data.loadDexDescriptions()
    release()
    const bundle = await pending
    assert.strictEqual(await reentrant, bundle)
    assert.deepEqual(calls, ['first', 'last'])
    await data.loadDexDescriptions()
    assert.deepEqual(calls, ['first', 'last'])
  } finally { release(); await server.close() }
})

test('a rejected canonical import does not publish false readiness', async () => {
  const { server, data, release } = await fixture({ fail: true })
  try {
    const seen = []
    const unsubscribe = data.subscribeDexDescriptions(() => seen.push(data.getDexDescriptionsReady()))
    const pending = data.loadDexDescriptions()
    release()
    await assert.rejects(pending, /fixture import rejected/)
    assert.equal(data.getDexDescriptionsReady(), false)
    assert.equal(data.getDexDescriptionsSync(), null)
    assert.deepEqual(seen, [])
    unsubscribe()
  } finally { release(); await server.close() }
})

for (const [kind, key, text] of [
  ['move', move, canonical.moves[move].text.ko],
  ['ability', ability, canonical.abilities[ability].text.ko],
  ['item', item, canonical.items[item].text.ko],
]) test(`mounted App refreshes selected ${kind} description on same key and language at canonical readiness`, async () => {
  const browser = new Window({ url: 'http://localhost/' })
  const routeRestored = new Promise(resolve => browser.addEventListener('hashchange', resolve, { once: true }))
  browser.location.hash = `#/dex?dexTab=${kind}&sel=${encodeURIComponent(`${kind}:${key}`)}`
  Object.assign(globalThis, { window: browser, document: browser.document, localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const { server, data, release, releaseUsage, mutated } = await fixture({ holdUsage: true })
  await data.loadMoveMetaByName()
  let usageSettled = false
  const usagePending = data.loadUsageTopMovesByKey().then(() => { usageSettled = true })
  const App = (await server.ssrLoadModule('/src/App.tsx')).default
  if (process.env.DEX_READINESS_MUTANT === '1') assert.equal(mutated(), true)
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  let descriptionNotifications = 0
  const originalStore = React.useSyncExternalStore
  const originalState = React.useState
  const stateSetters = new WeakMap()
  let holdStateUpdates = false
  React.useState = (...args) => {
    const [value, setter] = originalState(...args)
    if (!stateSetters.has(setter)) stateSetters.set(setter, (...updates) => {
      if (!holdStateUpdates) setter(...updates)
    })
    return [value, stateSetters.get(setter)]
  }
  React.useSyncExternalStore = (subscribe, getSnapshot, getServerSnapshot) => originalStore(
    subscribe === data.subscribeDexDescriptions
      ? notify => subscribe(() => { descriptionNotifications++; notify() })
      : subscribe,
    getSnapshot, getServerSnapshot,
  )
  try {
    await routeRestored
    await act(async () => root.render(React.createElement(App)))
    const description = () => [...host.querySelectorAll('.dex-detail-card .dex-detail-panel')].find(panel => panel.querySelector('strong')?.textContent === '설명')?.querySelector('.dex-description-copy')?.textContent
    assert.equal(data.getDexDescriptionsReady(), false)
    assert.equal(description(), '설명 데이터 없음')
    assert.equal(usageSettled, false, 'App global catalog completion must remain blocked')
    holdStateUpdates = true
    const originalHash = window.location.hash
    release()
    await act(async () => { await data.loadDexDescriptions() })
    assert.equal(usageSettled, false, 'description renders before App Promise.all completion')
    assert.equal(window.location.hash, originalHash)
    assert.equal(description(), text.detail || text.summary)
    assert.equal(descriptionNotifications, 1, 'mounted App must receive the readiness notification through its external-store hook')
  } finally {
    await act(async () => { root.unmount(); release(); releaseUsage(); await usagePending; await data.loadDexDescriptions() })
    React.useState = originalState
    React.useSyncExternalStore = originalStore
    host.remove(); await server.close(); await browser.happyDOM.abort()
  }
})
