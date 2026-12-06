import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

async function mounted({ key = 'rotom', mutant = false } = {}) {
  const browser = new Window({ url: 'http://localhost/' })
  const initialRoute = new Promise(resolve => browser.addEventListener('hashchange', resolve, { once: true }))
  browser.location.hash = `#/dex?dexTab=pokemon&sel=pokemon:${key}`
  const globals = ['window', 'document', 'localStorage', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', '__formKeyGate']
  const descriptors = new Map(globals.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  Object.assign(globalThis, { window: browser, document: browser.document, localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const gates = new Map(), calls = new Map(), waiting = new Map()
  globalThis.__formKeyGate = formKey => {
    calls.set(formKey, (calls.get(formKey) ?? 0) + 1)
    if (!gates.has(formKey)) {
      let release, reject
      const promise = new Promise((resolve, failGate) => { release = resolve; reject = failGate })
      gates.set(formKey, { promise, release, reject })
      waiting.get(formKey)?.()
    }
    return gates.get(formKey).promise
  }
  const server = await createSsrServer({ appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent', plugins: [{
    name: 'hold-post-real-json-lookup', enforce: 'pre',
    transform(source, id) {
      if (id.endsWith('/src/domain/champions/sharedLearnsets.ts')) {
        const seam = 'const data = await snapshot()'
        assert.ok(source.includes(seam))
        return source.replace(seam, `${seam}; await globalThis.__formKeyGate?.(key)`)
      }
      if (mutant && id.endsWith('/src/App.tsx')) {
        const hook = 'React.useSyncExternalStore(subscribeFormLearnsets, getDexFormSnapshot, getFormLearnsetServerSnapshot)'
        assert.ok(source.includes(hook), 'mutant targets the real mounted App subscription')
        return source.replace(hook, 'getDexFormSnapshot()')
      }
    },
  }] })
  const catalog = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
  await Promise.all([catalog.loadUsageTopMovesByKey(), catalog.loadMoveMetaByName(), catalog.loadDexDescriptions()])
  const App = (await server.ssrLoadModule('/src/App.tsx')).default
  const producer = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts')
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const originalState = React.useState, setters = new WeakMap()
  let hold = false
  React.useState = (...args) => {
    const [value, setter] = originalState(...args)
    if (!setters.has(setter)) setters.set(setter, (...updates) => { if (!hold) setter(...updates) })
    return [value, setters.get(setter)]
  }
  await initialRoute
  async function cleanup() {
    try {
      await act(async () => root.unmount())
      await act(async () => {
        for (const gate of gates.values()) gate.release()
        await Promise.allSettled([...gates.keys()].map(key => producer.requestFormLearnset(key)))
      })
    } finally {
      React.useState = originalState
      host.remove(); await server.close(); await browser.happyDOM.abort()
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else delete globalThis[name]
      }
    }
  }
  try { await act(async () => root.render(React.createElement(App))) }
  catch (error) { await cleanup(); throw error }
  return {
    browser, server, producer, host, calls, hold: () => { hold = true },
    entered(formKey) { return gates.has(formKey) ? Promise.resolve() : new Promise(resolve => waiting.set(formKey, resolve)) },
    release(formKey, reject = false) {
      const gate = gates.get(formKey)
      assert.ok(gate, `real JSON lookup entered for ${formKey}`)
      if (reject) gate.reject(new Error('form lookup failed'))
      else gate.release()
    },
    async navigate(next) {
      hold = false
      try {
        await act(async () => {
          const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }))
          window.location.hash = `#/dex?dexTab=pokemon&sel=pokemon:${next}`
          await changed
        })
      } finally { hold = true }
    },
    cleanup,
  }
}
const pool = fixture => fixture.host.querySelector('.dex-move-pool')

test('actual App updates selected Dex DOM on only canonical form publication; subscription mutant fails this readiness assertion', async () => {
  const fixture = await mounted({ mutant: process.env.FORM_SUBSCRIPTION_MUTANT === '1' })
  try {
    assert.match(pool(fixture)?.textContent ?? '', /불러오는 중/)
    fixture.hold()
    await fixture.entered('rotom')
    await act(async () => { fixture.release('rotom'); await fixture.producer.requestFormLearnset('rotom') })
    assert.match(pool(fixture)?.textContent ?? '', /전체 42 · 표시 42/)
    assert.equal(pool(fixture).querySelectorAll('tbody tr').length, 42)
    assert.equal(fixture.calls.get('rotom'), 1)
  } finally { await fixture.cleanup() }
})

test('actual App keeps B selected when A settles late and reuses exact-key A on return', async () => {
  const fixture = await mounted()
  try {
    fixture.hold()
    await fixture.navigate('mega-meowstic')
    await fixture.entered('mega-meowstic')
    await act(async () => { fixture.release('mega-meowstic'); await fixture.producer.requestFormLearnset('mega-meowstic') })
    assert.match(pool(fixture)?.textContent ?? '', /성별·품종/)
    await fixture.entered('rotom')
    await act(async () => { fixture.release('rotom'); await fixture.producer.requestFormLearnset('rotom') })
    assert.match(pool(fixture)?.textContent ?? '', /성별·품종/)
    await fixture.navigate('rotom')
    assert.match(pool(fixture)?.textContent ?? '', /전체 42/)
    assert.equal(fixture.calls.get('rotom'), 1)
  } finally { await fixture.cleanup() }
})

test('actual App failure shows retry instead of missing/zero and never retries on rerender', async () => {
  const fixture = await mounted()
  try {
    fixture.hold()
    await fixture.entered('rotom')
    await act(async () => { fixture.release('rotom', true); await assert.rejects(fixture.producer.requestFormLearnset('rotom'), /form lookup failed/) })
    assert.match(pool(fixture)?.textContent ?? '', /불러오지 못했습니다/)
    assert.ok([...pool(fixture).querySelectorAll('button')].some(button => button.textContent === '다시 시도'))
    await act(async () => fixture.host.dispatchEvent(new window.Event('mouseover', { bubbles: true })))
    assert.equal(fixture.calls.get('rotom'), 1)
  } finally { await fixture.cleanup() }
})
