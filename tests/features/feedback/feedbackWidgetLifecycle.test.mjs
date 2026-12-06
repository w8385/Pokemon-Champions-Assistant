import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const source = () => readFileSync(new URL('../../../src/features/feedback/FeedbackWidget.tsx', import.meta.url), 'utf8')
const view = { mainSection: 'home', activeTab: 'party', sampleWorkbenchTab: 'builder', sampleLibraryDetailOpen: false, dexSearchMode: 'pokemon', dexDetailOpen: false }
const browser = new Window({ url: 'http://localhost/' })
const frames = new Map()
const previousGlobals = new Map(['window', 'document', 'HTMLElement', 'Element', 'IS_REACT_ACT_ENVIRONMENT', '__feedbackCaptureFixture', '__feedbackTransportFixture'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
globalThis.__feedbackCaptureFixture = { calls: [] }
globalThis.__feedbackTransportFixture = () => { throw new Error('Unexpected fixture transport') }
const revoked = []
browser.URL.createObjectURL = () => 'blob:fixture-feedback'
browser.URL.revokeObjectURL = url => { revoked.push(url) }
let nextFrame = 0
browser.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame }
browser.cancelAnimationFrame = id => { frames.delete(id) }
async function frame() {
  const pending = [...frames.values()]; frames.clear()
  await act(async () => { for (const callback of pending) callback(0); await Promise.resolve() })
}
Object.assign(globalThis, { window: browser, document: browser.document, HTMLElement: browser.HTMLElement, Element: browser.Element, IS_REACT_ACT_ENVIRONMENT: true })
const { createRoot } = await import('react-dom/client')
const server = await createSsrServer({
  server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent',
  plugins: [{ name: 'feedback-offline-fixtures', enforce: 'pre', load(id) {
    if (id.endsWith('/src/features/feedback/feedbackScreenshot.ts')) return `export async function captureFeedbackScreenshot(signal) { globalThis.__feedbackCaptureFixture.calls.push(signal); if (signal.aborted) throw new Error('aborted'); if (globalThis.__feedbackCaptureFixture.fail) throw new Error('fixture failure'); return { blob: new Blob(['fixture'], { type: 'image/png' }), width: 2, height: 2 } }`
  }, transform(code, id) {
    if (id.endsWith('/src/features/feedback/feedbackTransport.ts')) return code.replace('const fetchImpl = options.fetchImpl ?? fetch', 'const fetchImpl = options.fetchImpl ?? globalThis.__feedbackTransportFixture')
  } }],
})
const { FeedbackWidget } = await server.ssrLoadModule('/src/features/feedback/FeedbackWidget.tsx')
test.after(async () => {
  await server.close(); await browser.happyDOM.abort()
  for (const [key, descriptor] of previousGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
})
async function mount() {
  const host = document.createElement('div'); document.body.append(host)
  const root = createRoot(host)
  const props = { language: 'en', view, endpoint: '/api/feedback' }
  await act(async () => root.render(React.createElement(FeedbackWidget, props)))
  const launcher = host.querySelector('.feedback-launcher')
  return { host, root, launcher, rerender: async changes => act(async () => root.render(React.createElement(FeedbackWidget, { ...props, ...changes }))), cleanup: async () => { await act(async () => root.unmount()); host.remove(); frames.clear() } }
}
async function click(element) { assert.ok(element); await act(async () => element.click()) }
async function observedMount() {
  const originalRef = React.useRef, originalCallback = React.useCallback
  const refs = new Set(), closeCallbacks = new Set()
  React.useRef = (...args) => { const ref = originalRef(...args); refs.add(ref); return ref }
  React.useCallback = (callback, dependencies) => {
    const stable = originalCallback(callback, dependencies)
    if (callback.toString().includes('statusRef.current') && callback.toString().includes('setOpen(false)')) closeCallbacks.add(stable)
    return stable
  }
  try {
    const mounted = await mount()
    assert.equal(closeCallbacks.size, 1)
    const launcherRef = [...refs].find(ref => ref.current === mounted.launcher)
    assert.ok(launcherRef)
    return { ...mounted, launcherRef, close: [...closeCallbacks][0] }
  } finally { React.useRef = originalRef; React.useCallback = originalCallback }
}
async function key(target, name, shiftKey = false) { await act(async () => target.dispatchEvent(new browser.KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true, cancelable: true }))) }
const button = label => [...document.querySelectorAll('button')].find(node => node.getAttribute('aria-label') === label || node.textContent.trim() === label)
async function typeMessage(value) {
  const textarea = document.querySelector('#feedback-message')
  await act(async () => { browser.HTMLTextAreaElement.prototype.__lookupSetter__('value').call(textarea, value); textarea.dispatchEvent(new browser.Event('input', { bubbles: true })) })
  return textarea
}

test('status mirrors synchronize only in commit and capture starts in launcher event', () => {
  const text = source()
  assert.doesNotMatch(text, /const statusRef = React\.useRef<FeedbackStatus>\('idle'\)\s*statusRef\.current = status/)
  assert.doesNotMatch(text, /const screenshotStatusRef = React\.useRef<FeedbackScreenshotStatus>\('idle'\)\s*screenshotStatusRef\.current = screenshotStatus/)
  assert.match(text, /React\.useLayoutEffect\(\(\) => \{ statusRef\.current = status \}, \[status\]\)/)
  assert.match(text, /React\.useLayoutEffect\(\(\) => \{ screenshotStatusRef\.current = screenshotStatus \}, \[screenshotStatus\]\)/)
  assert.doesNotMatch(text, /React\.useEffect\(\(\) => \{\s*if \(open && status !== 'sent'/)
})

test('open lifecycle preserves dirty focus on rerender and restores captured launcher with exact scroll state', async () => {
  const mounted = await mount()
  document.body.style.overflow = 'clip'
  try {
    mounted.launcher.focus(); await click(mounted.launcher)
    assert.equal(document.body.style.overflow, 'hidden')
    await frame()
    const textarea = document.querySelector('#feedback-message')
    assert.ok(document.activeElement === textarea)
    await typeMessage('draft')
    textarea.focus()
    await mounted.rerender({ language: 'ja', view: { ...view } })
    assert.ok(document.activeElement === textarea)
    assert.equal(textarea.value, 'draft')
    await key(textarea, 'Escape')
    assert.ok(document.querySelector('[role="dialog"]') === null)
    assert.ok(document.activeElement === mounted.launcher)
    assert.equal(document.body.style.overflow, 'clip')
  } finally { await mounted.cleanup(); document.body.style.overflow = '' }
})

test('detached launcher restores focus to existing main button', async () => {
  const main = document.createElement('main'); main.innerHTML = '<button>Fallback</button>'; document.body.append(main)
  const mounted = await mount()
  try {
    await click(mounted.launcher)
    mounted.launcher.remove()
    await click(button('Close'))
    assert.ok(document.activeElement === main.querySelector('button'))
  } finally { await mounted.cleanup(); main.remove() }
})

test('visible Tab and Shift+Tab wrap, and pending initial-focus frame is canceled on close', async () => {
  const mounted = await mount()
  // keep: Happy DOM has no layout engine; visible controls need explicit geometry.
  const original = browser.HTMLElement.prototype.getClientRects
  browser.HTMLElement.prototype.getClientRects = function () { return this.closest('[role="dialog"]') && !this.disabled && !this.hidden && this.getAttribute('aria-hidden') !== 'true' ? [this.getBoundingClientRect()] : [] }
  try {
    await click(mounted.launcher)
    const dialog = document.querySelector('[role="dialog"]')
    const nodes = [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]), summary, a[href], [tabindex="0"]')].filter(node => node.getClientRects().length)
    nodes.at(-1).focus(); await key(nodes.at(-1), 'Tab'); assert.ok(document.activeElement === nodes[0])
    nodes[0].focus(); await key(nodes[0], 'Tab', true); assert.ok(document.activeElement === nodes.at(-1))
    await click(button('Close'))
    await frame()
    assert.ok(document.activeElement === mounted.launcher)
  } finally { browser.HTMLElement.prototype.getClientRects = original; await mounted.cleanup() }
})

test('launcher starts one capture after two frames; close before capture I/O aborts the pending run', async () => {
  const mounted = await mount()
  globalThis.__feedbackCaptureFixture.calls.length = 0
  try {
    await click(mounted.launcher)
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 0)
    assert.ok(document.querySelector('.feedback-screenshot-capturing'))
    await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 0)
    await click(button('Close'))
    await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 0)
    await click(mounted.launcher)
    await frame(); await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 1)
    assert.ok(document.querySelector('.feedback-screenshot-ready'))
  } finally { await mounted.cleanup() }
})

test('explicit removal survives empty reopen; recapture is user-owned and revokes previous URL', async () => {
  const mounted = await mount()
  globalThis.__feedbackCaptureFixture.calls.length = 0; revoked.length = 0
  try {
    await click(mounted.launcher)
    await frame(); await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 1)
    await click(button('Remove capture'))
    assert.deepEqual(revoked, ['blob:fixture-feedback'])
    await click(button('Close'))
    await click(mounted.launcher)
    await frame(); await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 1)
    assert.ok(document.querySelector('.feedback-screenshot-removed'))
    await click(button('Capture again'))
    await frame(); await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 2)
  } finally { await mounted.cleanup() }
})

test('fixture failed screenshot allows text-only error, retry retains ID and draft, valid 202 clears', async () => {
  const mounted = await mount()
  const requests = []
  globalThis.__feedbackCaptureFixture.fail = true
  globalThis.__feedbackTransportFixture = async (url, options) => {
    assert.equal(url, '/api/feedback')
    assert.equal(options.method, 'POST')
    const payload = JSON.parse(options.body)
    requests.push(payload)
    return requests.length === 1 ? { status: 429, headers: { get: () => '1' } } : { status: 202, json: async () => ({ ok: true, receiptId: 'fixture' }) }
  }
  const warn = console.warn, reports = []
  console.warn = (...args) => reports.push(args)
  try {
    await click(mounted.launcher)
    await frame(); await frame()
    assert.ok(document.querySelector('.feedback-screenshot-failed'))
    assert.equal(reports.length, 1)
    assert.equal(reports[0][0], '[feedback] screenshot capture failed')
    assert.equal(reports[0][1].message, 'fixture failure')
    await typeMessage('fixture draft')
    await click(button('Send'))
    assert.ok(document.querySelector('.feedback-submit-error'))
    assert.equal(document.querySelector('#feedback-message').value, 'fixture draft')
    await click(button('Try again'))
    assert.equal(requests.length, 2)
    assert.equal(requests[0].submissionId, requests[1].submissionId)
    assert.equal(requests[0].message, 'fixture draft')
    assert.ok(document.querySelector('#feedback-message') === null)
    assert.ok(document.querySelector('.feedback-complete'))
    assert.equal(reports.length, 1)
  } finally { console.warn = warn; globalThis.__feedbackCaptureFixture.fail = false; globalThis.__feedbackTransportFixture = () => { throw new Error('Unexpected fixture transport') }; await mounted.cleanup() }
})

test('same-turn owner close aborts opening capture and cannot dismiss an accepted pending submission', async () => {
  const mounted = await observedMount()
  let release
  globalThis.__feedbackCaptureFixture.calls.length = 0
  try {
    await act(async () => { mounted.launcher.click(); mounted.close() })
    assert.ok(document.querySelector('[role="dialog"]') === null)
    await frame(); await frame()
    assert.equal(globalThis.__feedbackCaptureFixture.calls.length, 0)
    await click(mounted.launcher)
    await frame(); await frame()
    await typeMessage('same-turn pending draft')
    globalThis.__feedbackTransportFixture = () => new Promise(resolve => { release = resolve })
    await act(async () => { button('Send').click(); mounted.close() })
    assert.equal(typeof release, 'function')
    assert.ok(document.querySelector('[role="dialog"]'))
    assert.equal(document.querySelector('[role="dialog"]').getAttribute('aria-busy'), 'true')
    await act(async () => release({ status: 429, headers: { get: () => '1' } }))
    assert.equal(document.querySelector('#feedback-message').value, 'same-turn pending draft')
  } finally {
    if (release) await act(async () => release({ status: 429, headers: { get: () => '1' } }))
    globalThis.__feedbackTransportFixture = () => { throw new Error('Unexpected fixture transport') }
    await mounted.cleanup()
  }
})

test('cleanup focuses the captured connected launcher rather than a replacement ref target', async () => {
  const mounted = await observedMount()
  const replacement = document.createElement('button'); replacement.textContent = 'Replacement'; document.body.append(replacement)
  try {
    mounted.launcher.focus(); await click(mounted.launcher)
    mounted.launcherRef.current = replacement
    await click(button('Close'))
    assert.ok(document.activeElement === mounted.launcher)
    assert.ok(document.activeElement !== replacement)
  } finally { await mounted.cleanup(); replacement.remove() }
})

test('empty visible focusables keep Tab and Shift+Tab inside the actual dialog', async () => {
  const mounted = await mount()
  const original = browser.HTMLElement.prototype.getClientRects
  browser.HTMLElement.prototype.getClientRects = () => []
  try {
    await click(mounted.launcher)
    const dialog = document.querySelector('[role="dialog"]')
    for (const shiftKey of [false, true]) {
      mounted.launcher.focus()
      const event = new browser.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
      await act(async () => dialog.dispatchEvent(event))
      assert.equal(event.defaultPrevented, true)
      assert.ok(document.activeElement === dialog)
    }
  } finally { browser.HTMLElement.prototype.getClientRects = original; await mounted.cleanup() }
})

test('pending fixture submission blocks immediate Escape until the response settles', async () => {
  const mounted = await mount()
  let release
  const pending = new Promise(resolve => { release = resolve })
  globalThis.__feedbackTransportFixture = async () => pending
  try {
    await click(mounted.launcher)
    await frame(); await frame()
    await typeMessage('pending draft')
    await click(button('Send'))
    const dialog = document.querySelector('[role="dialog"]')
    await key(dialog, 'Escape')
    assert.ok(document.querySelector('[role="dialog"]') === dialog)
    assert.equal(dialog.getAttribute('aria-busy'), 'true')
    await act(async () => release({ status: 429, headers: { get: () => '1' } }))
    assert.equal(document.querySelector('#feedback-message').value, 'pending draft')
    await key(dialog, 'Escape')
    assert.ok(document.querySelector('[role="dialog"]') === null)
  } finally {
    await act(async () => release({ status: 429, headers: { get: () => '1' } }))
    globalThis.__feedbackTransportFixture = () => { throw new Error('Unexpected fixture transport') }
    await mounted.cleanup()
  }
})
