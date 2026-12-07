import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from './ssrServer.mjs'

export async function mounted({ mutant = false, attacker = 'rotom', defender = 'garchomp', moves = ['', '', '', ''] } = {}) {
  const browser = new Window({ url: 'http://localhost/' })
  const names = ['window', 'document', 'localStorage', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT', '__quickFormGate']
  const descriptors = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  Object.assign(globalThis, { window: browser, document: browser.document, localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const gates = new Map(), counts = new Map(), pending = new Map()
  globalThis.__quickFormGate = key => {
    counts.set(key, (counts.get(key) ?? 0) + 1)
    if (!gates.has(key)) {
      let release, reject
      const promise = new Promise((resolve, fail) => { release = resolve; reject = fail })
      gates.set(key, { promise, release, reject })
      pending.get(key)?.()
    }
    return gates.get(key).promise
  }
  let server, root, host, producer, originalState
  try {
    server = await createSsrServer({ appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent', plugins: [{
      name: 'hold-quick-real-json-lookup', enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/src/domain/champions/sharedLearnsets.ts')) {
          const seam = 'const data = await snapshot()'
          assert.ok(source.includes(seam))
          return source.replace(seam, `${seam}; await globalThis.__quickFormGate?.(key)`)
        }
        if (mutant && id.endsWith('/src/features/damage/useQuickDamageState.ts')) {
          const hook = 'React.useSyncExternalStore(subscribeFormLearnsets, getAttackerSnapshot, getFormLearnsetServerSnapshot)'
          assert.ok(source.includes(hook), 'mutant must remove the real Quick attacker subscription')
          return source.replace(hook, 'getAttackerSnapshot()')
        }
      },
    }] })
    const catalog = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
    await Promise.all([catalog.loadUsageTopMovesByKey(), catalog.loadMoveMetaByName()])
    const [{ QuickDamagePanel }, { quickBlank }, shared] = await Promise.all([
      server.ssrLoadModule('/src/features/damage/QuickDamagePanel.tsx'),
      server.ssrLoadModule('/src/features/damage/quickModel.ts'),
      server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts'),
    ])
    producer = shared
    const { createRoot } = await import('react-dom/client')
    host = document.createElement('div'); document.body.append(host)
    root = createRoot(host)
    originalState = React.useState
    const wrappers = new WeakMap()
    let hold = false
    React.useState = (...args) => {
      const [value, setter] = originalState(...args)
      if (!wrappers.has(setter)) wrappers.set(setter, (...updates) => { if (!hold) setter(...updates) })
      return [value, wrappers.get(setter)]
    }
    const side = (key, slots = ['', '', '', '']) => ({ ...quickBlank(), key, moves: slots })
    const props = (a, d, slots = moves) => ({ language: 'ko', tooltipForMove: () => ({}), comparisonMode: true, comparisonSlots: [0, 1], initialSides: [side(a, slots), side(d)] })
    await act(async () => root.render(React.createElement(QuickDamagePanel, props(attacker, defender))))
    return {
      host, browser, producer, counts, hold: () => { hold = true }, resume: () => { hold = false },
      entered(key) { return gates.has(key) ? Promise.resolve() : new Promise(resolve => pending.set(key, resolve)) },
      async settle(key, fail = false) {
        await this.entered(key)
        await act(async () => {
          if (fail) gates.get(key).reject(new Error('held lookup failed'))
          else gates.get(key).release()
          if (fail) await assert.rejects(producer.requestFormLearnset(key), /held lookup failed/)
          else await producer.requestFormLearnset(key)
        })
      },
      async change(a, d, slots = moves) {
        hold = false
        try { await act(async () => root.render(React.createElement(QuickDamagePanel, props(a, d, slots)))) }
        finally { hold = true }
      },
      async cleanup() {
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
      },
    }
  } catch (error) {
    try {
      if (root) await act(async () => root.unmount())
      for (const gate of gates.values()) gate.release()
      if (producer) await Promise.allSettled([...gates.keys()].map(key => producer.requestFormLearnset(key)))
    } finally {
      if (originalState) React.useState = originalState
      host?.remove(); await server?.close(); await browser.happyDOM.abort()
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else delete globalThis[name]
      }
    }
    throw error
  }
}
export const card = (fixture, side) => fixture.host.querySelector(`.quick-side-card[data-side="${side}"]`)
