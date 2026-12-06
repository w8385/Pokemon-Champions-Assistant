import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const browser = new Window({ url: 'http://localhost/' })
Object.assign(globalThis, { window: browser, document: browser.document, HTMLElement: browser.HTMLElement, Element: browser.Element, IS_REACT_ACT_ENVIRONMENT: true })
const { createRoot } = await import('react-dom/client')
const server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
const { EffortTuningModal } = await server.ssrLoadModule('/src/shared/display/EffortTuningModal.tsx')
test.after(async () => { await server.close(); await browser.happyDOM.abort() })

const evs = { hp: 0, attack: 0, defense: 0, spAttack: 0, spDefense: 0, speed: 0 }
const base = { evs, nature: 'hardy', natureOptions: [{ id: 'hardy', label: 'Hardy' }], actualValue: () => 100, onEffort() {}, onNature() {}, translate: value => value, statTheme: () => '', onOverride() {}, override: { hp: '123' } }
async function mount(props) {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(EffortTuningModal, { ...base, ...props })))
  return { host, rerender: async next => act(async () => root.render(React.createElement(EffortTuningModal, { ...base, ...next }))), cleanup: async () => { await act(async () => root.unmount()); host.remove() } }
}
async function key(target, key, shiftKey = false) { await act(async () => target.dispatchEvent(new browser.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }))) }
async function click(target) { await act(async () => target.click()) }

test('close callback ref is updated in commit, not during render', () => {
  const source = readFileSync(new URL('../../../src/shared/display/EffortTuningModal.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /closeRef\.current\s*=\s*onClose\s*\n\s*const dialogRef/)
  assert.match(source, /React\.useLayoutEffect\(\(\) => \{\s*closeRef\.current = onClose\s*\}, \[onClose\]\)/)
})

test('callback rerender preserves dirty input focus and original opener; Escape uses latest committed callback', async () => {
  const original = document.createElement('button'); const replacement = document.createElement('button')
  document.body.append(original, replacement); original.focus()
  const events = []
  const mounted = await mount({ opener: original, onClose: () => events.push('old') })
  const input = mounted.host.querySelector('input[type="number"]')
  input.focus()
  assert.equal(input.value, '123')
  await mounted.rerender({ opener: replacement, onClose: () => events.push('new') })
  assert.equal(document.activeElement, input)
  assert.equal(input.value, '123')
  await key(input, 'Escape')
  assert.deepEqual(events, ['new'])
  await mounted.cleanup()
  assert.equal(document.activeElement, original)
  original.remove(); replacement.remove()
})

test('Tab and Shift+Tab wrap real visible controls, close button and backdrop retain callbacks', async () => {
  const opener = document.createElement('button'); document.body.append(opener); opener.focus()
  const events = []
  const mounted = await mount({ opener, onClose: () => events.push('close') })
  // keep: Happy DOM has no layout engine; visibility needs explicit geometry.
  const originalRects = browser.HTMLElement.prototype.getClientRects
  browser.HTMLElement.prototype.getClientRects = function () { return [this.getBoundingClientRect()] }
  try {
    const focusables = [...mounted.host.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex="0"]')]
    const first = focusables[0], last = focusables.at(-1)
    last.focus(); await key(last, 'Tab'); assert.equal(document.activeElement, first)
    first.focus(); await key(first, 'Tab', true); assert.equal(document.activeElement, last)
    await click(mounted.host.querySelector('.modal-header button'))
    await click(mounted.host.querySelector('.modal-backdrop'))
    await click(mounted.host.querySelector('[role="dialog"]'))
    assert.deepEqual(events, ['close', 'close'])
  } finally { browser.HTMLElement.prototype.getClientRects = originalRects; await mounted.cleanup(); opener.remove() }
})

test('detached opener restores focus to the existing main fallback', async () => {
  const fallback = document.createElement('main'); fallback.innerHTML = '<button>Fallback</button>'; document.body.append(fallback)
  const opener = document.createElement('button'); document.body.append(opener); opener.focus()
  const mounted = await mount({ opener, onClose() {} })
  opener.remove()
  await mounted.cleanup()
  assert.equal(document.activeElement, fallback.querySelector('button'))
  fallback.remove()
})
