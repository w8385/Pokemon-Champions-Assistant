import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const browser = new Window({ url: 'http://localhost/' })
const names = ['window', 'document', 'HTMLElement', 'Element', 'IS_REACT_ACT_ENVIRONMENT']
const descriptors = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
Object.defineProperties(globalThis, {
  window: { configurable: true, value: browser },
  document: { configurable: true, value: browser.document },
  HTMLElement: { configurable: true, value: browser.HTMLElement },
  Element: { configurable: true, value: browser.Element },
  IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true },
})
const { createRoot } = await import('react-dom/client')
const server = await createSsrServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
const { DexMovePoolSection } = await server.ssrLoadModule('/src/features/dex/DexMovePoolSection.tsx')
test.after(async () => {
  try { await server.close(); await browser.happyDOM.abort() } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  }
})

const moves = [{ name: '섀도볼', type: 'ghost' }, { name: '도깨비불', type: 'fire' }]
const base = {
  recordKey: 'A', language: 'ko', status: 'ready', moves,
  metaForMove: name => name === '섀도볼'
    ? { type: 'ghost', category: 'special', power: 80, accuracy: 100, pp: 15 }
    : { type: 'fire', category: 'status', power: null, accuracy: 85, pp: 15 },
  displayMoveName: name => name,
  renderTypeBadge: type => React.createElement('span', {}, type),
  detailHref: name => `#/dex/move/${encodeURIComponent(name)}`,
  onNavigate() {},
}
async function mount() {
  const host = browser.document.createElement('div')
  browser.document.body.append(host)
  const root = createRoot(host)
  const render = async overrides => act(async () => root.render(React.createElement(DexMovePoolSection, { ...base, ...overrides })))
  try { await render({}) } catch (error) { await act(async () => root.unmount()); host.remove(); throw error }
  return { host, render, cleanup: async () => { await act(async () => root.unmount()); host.remove() } }
}
async function change(element, value) {
  await act(async () => {
    const prototype = element.tagName === 'SELECT' ? browser.HTMLSelectElement.prototype : browser.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
    element.dispatchEvent(new browser.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
function controls(host) {
  const [query, type, category] = host.querySelectorAll('.dex-move-pool-filters input, .dex-move-pool-filters select')
  return { query, type, category }
}
function values(host) {
  const { query, type, category } = controls(host)
  return [query.value, type.value, category.value]
}

test('same record rerenders retain all three filters, focus and input identity', async () => {
  const view = await mount()
  try {
    const { query, type, category } = controls(view.host)
    await change(query, '섀')
    await change(type, 'ghost')
    await change(category, 'special')
    query.focus()
    assert.deepEqual(values(view.host), ['섀', 'ghost', 'special'])
    await view.render({ language: 'en', moves: [...moves] })
    assert.deepEqual(values(view.host), ['섀', 'ghost', 'special'])
    assert.equal(controls(view.host).query === query, true)
    assert.equal(browser.document.activeElement === query, true)
    assert.match(view.host.textContent, /Shown 1/)
    await view.render({ language: 'en', status: 'loading', moves: [...moves] })
    assert.equal(view.host.querySelector('section').getAttribute('aria-busy'), 'true')
    assert.match(view.host.textContent, /Loading move data/)
    await view.render({ language: 'en', status: 'ready', moves: [...moves] })
    assert.deepEqual(values(view.host), ['섀', 'ghost', 'special'])
    assert.match(view.host.textContent, /Shown 1/)
  } finally { await view.cleanup() }
})

test('changing record identity clears all filters and never resurrects A after B', async () => {
  const view = await mount()
  try {
    const { query, type, category } = controls(view.host)
    await change(query, '섀')
    await change(type, 'ghost')
    await change(category, 'special')
    query.focus()
    await view.render({ recordKey: 'B', moves: [...moves] })
    assert.deepEqual(values(view.host), ['', '', ''])
    assert.equal(controls(view.host).query, query)
    assert.equal(browser.document.activeElement, query)
    assert.match(view.host.textContent, /표시 2/)
    await view.render({ recordKey: 'A' })
    assert.deepEqual(values(view.host), ['', '', ''])
    assert.equal(controls(view.host).query, query)
    assert.match(view.host.textContent, /표시 2/)
  } finally { await view.cleanup() }
})

test('nonready states, genuine empty pool and retry retain their existing distinct controls', async () => {
  const retries = []
  const view = await mount()
  try {
    for (const status of ['idle', 'loading', 'missing', 'error']) {
      await view.render({ status, onRetry: () => retries.push(status) })
      assert.equal(view.host.querySelector('table'), null)
      assert.doesNotMatch(view.host.textContent, /전체 0 · 표시 0/)
      assert.equal(view.host.querySelector('button') !== null, status === 'error')
      assert.equal(view.host.querySelector('section').getAttribute('aria-busy'), status === 'loading' ? 'true' : 'false')
    }
    await act(async () => view.host.querySelector('button').click())
    assert.deepEqual(retries, ['error'])
    await view.render({ status: 'ready', moves: [] })
    assert.match(view.host.textContent, /전체 0 · 표시 0/)
    assert.equal(view.host.querySelector('.dex-move-pool-filters'), null)
  } finally { await view.cleanup() }
})
