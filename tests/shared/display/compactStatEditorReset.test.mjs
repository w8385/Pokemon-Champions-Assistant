import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const browser = new Window({ url: 'http://localhost/' })
const originalGlobals = Object.fromEntries(['window', 'document', 'HTMLElement', 'Element', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
Object.assign(globalThis, { window: browser, document: browser.document, HTMLElement: browser.HTMLElement, Element: browser.Element, IS_REACT_ACT_ENVIRONMENT: true })
const { createRoot } = await import('react-dom/client')
const server = await createSsrServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
const { CompactStatEditor } = await server.ssrLoadModule('/src/shared/display/CompactStatEditor.tsx')
test.after(async () => {
  await server.close()
  await browser.happyDOM.abort()
  for (const [key, descriptor] of Object.entries(originalGlobals)) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
})

const keys = ['hp', 'attack', 'defense', 'spAttack', 'spDefense', 'speed']
const zero = () => Object.fromEntries(keys.map(key => [key, 0]))
const stats = keys.map(key => ({ key, label: key, theme: '', value: 100, ev: 0 }))

async function mount(run) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  let identity = 'A', nature = 'hardy', evs = zero(), tick = 0
  const efforts = [], spreads = [], natures = [], observations = []
  const read = () => ({ effort: Number(host.querySelector('input[aria-label="HP Effort slider"]')?.value), notice: host.querySelector('[role="status"]')?.textContent })
  function Parent() {
    React.useLayoutEffect(() => { observations.push({ identity, nature, tick, ...read() }) })
    return React.createElement(CompactStatEditor, {
      identity, nature, evs, stats, language: 'en', actualValue: (_key, effort) => effort ?? 100,
      onEffort: (key, value) => efforts.push([key, value]),
      onSpread: value => spreads.push(value), onNature: value => natures.push(value),
    })
  }
  async function render(next = {}) {
    identity = next.identity ?? identity
    nature = next.nature ?? nature
    evs = next.evs ?? evs
    tick++
    await act(async () => root.render(React.createElement(Parent)))
  }
  try { await render(); await run({ host, render, read, observations, efforts, spreads, natures }) }
  finally { await act(async () => root.unmount()); host.remove() }
}

async function preview(host, value) {
  const input = host.querySelector('input[aria-label="HP Effort slider"]')
  await act(async () => {
    input.dispatchEvent(new browser.PointerEvent('pointerdown', { bubbles: true, isPrimary: true }))
    const nativeSetter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value').set
    nativeSetter.call(input, String(value))
    input.dispatchEvent(new browser.Event('input', { bubbles: true }))
    input.dispatchEvent(new browser.Event('change', { bubbles: true }))
  })
}

async function preset(host) {
  await act(async () => host.querySelector('button[aria-label="HB · H32 · B32"]').click())
}

test('nature transition clears only notice before commit, retaining a real slider preview', async () => {
  await mount(async ({ host, render, read, observations, efforts, natures }) => {
    await preview(host, 9)
    await act(async () => host.querySelector('button[aria-label="Attack · boosting nature ×1.1"]').click())
    assert.equal(natures.length, 1)
    assert.notEqual(read().notice, '')
    await render({ nature: natures[0] })
    assert.deepEqual(observations.at(-1), { identity: 'A', nature: natures[0], tick: 2, effort: 9, notice: '' })
    assert.deepEqual(read(), { effort: 9, notice: '' })
    assert.deepEqual(efforts, [])
  })
})

test('normal slider commit retains original effort callback contract', async () => {
  await mount(async ({ host, efforts, read }) => {
    const input = host.querySelector('input[aria-label="HP Effort slider"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value').set.call(input, '8')
      input.dispatchEvent(new browser.Event('input', { bubbles: true }))
      input.dispatchEvent(new browser.Event('change', { bubbles: true }))
    })
    assert.deepEqual(efforts, [['hp', 8]])
    assert.equal(read().effort, 0, 'controlled parent does not apply a callback as a prop change')
  })
})

test('identity transition commits no stale draft or notice before parent layout observation', async () => {
  await mount(async ({ host, render, read, observations, efforts, spreads }) => {
    await preview(host, 12)
    assert.equal(read().effort, 12, 'actual mounted range input must own the preview')
    await preset(host)
    assert.match(read().notice, /HB/)
    await preview(host, 12)
    await render()
    assert.deepEqual(observations.at(-1), { identity: 'A', nature: 'hardy', tick: 2, effort: 12, notice: 'HB · H32 · B32' })
    await render({ identity: 'B', evs: zero() })
    assert.deepEqual(observations.at(-1), { identity: 'B', nature: 'hardy', tick: 3, effort: 0, notice: '' })
    assert.deepEqual(read(), { effort: 0, notice: '' })
    await render({ identity: 'A' })
    assert.deepEqual(observations.at(-1), { identity: 'A', nature: 'hardy', tick: 4, effort: 0, notice: '' })
    assert.deepEqual(efforts, [])
    assert.equal(spreads.length, 1)
  })
})
