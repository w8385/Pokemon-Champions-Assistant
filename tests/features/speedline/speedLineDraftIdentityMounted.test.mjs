import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'
import { defaultSpeedLineState } from '../../../src/features/speedline/speedLineState.ts'

const rows = [
  { key: 'starmie', speed: 115, name_ko: '스타미', name_en: 'Starmie', types: [] },
  { key: 'venusaur', speed: 80, name_ko: '이상해꽃', name_en: 'Venusaur', types: [] },
  { key: 'garchomp', speed: 102, name_ko: '한카리아스', name_en: 'Garchomp', types: [] },
]
let server, Panel
 test.before(async () => { server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } }); Panel = (await server.ssrLoadModule('/src/features/speedline/SpeedLineRangesPanel.tsx')).default })
test.after(async () => { await server?.close() })

async function mounted(run) {
  const window = new Window({ url: 'http://localhost/' })
  const globals = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']
  const originals = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  let root
  try {
    globalThis.window = window
    globalThis.document = window.document
    globalThis.HTMLElement = window.HTMLElement
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    const { createRoot } = await import('react-dom/client')
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    let change, changePresentation, accept = true
    const observed = []
    function Parent() {
      const [state, setState] = React.useState({ ...defaultSpeedLineState, referenceKey: 'starmie', referenceEffort: 0 })
      const [presentation, setPresentation] = React.useState({ rows, language: 'ko' })
      change = patch => setState(previous => ({ ...previous, ...patch }))
      changePresentation = setPresentation
      React.useLayoutEffect(() => {
        observed.push({ state, number: container.querySelector('input[type="number"]')?.value, query: container.querySelector('#speed-coverage-target-search')?.value, invalid: container.querySelector('input[type="number"]')?.getAttribute('aria-invalid') })
      })
      return React.createElement(Panel, { rows: presentation.rows, state, onChange: next => { if (accept) setState(next) }, language: presentation.language, translate: x => x, displayName: x => x.name_ko })
    }
    const external = async patch => { await act(async () => change(patch)); return observed.at(-1) }
    const presentation = async patch => { await act(async () => changePresentation(previous => ({ ...previous, ...patch }))) }
    const input = async (selector, value) => {
      const element = container.querySelector(selector)
      assert.ok(element, selector)
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(element, value)
        element.dispatchEvent(new window.Event('input', { bubbles: true }))
        element.dispatchEvent(new window.Event('change', { bubbles: true }))
      })
      return element
    }
    await act(async () => root.render(React.createElement(Parent)))
    await run({ container, external, presentation, setAccept: value => { accept = value }, input, observed })
  } finally {
    try { if (root) await act(async () => root.unmount()) }
    finally {
      try { await window.happyDOM.abort() }
      finally {
        window.close()
        for (const key of globals) {
          const descriptor = originals.get(key)
          if (descriptor) Object.defineProperty(globalThis, key, descriptor)
          else delete globalThis[key]
        }
      }
    }
  }
}

test('external numeric effort is coherent in the parent layout observation before passive effects', async () => {
  await mounted(async ({ container, external, observed }) => {
    const number = container.querySelector('input[type="number"]')
    number.focus()
    const first = observed.length
    const snapshot = await external({ referenceEffort: 6 })
    assert.equal(observed.length, first + 1)
    assert.equal(snapshot.state.referenceEffort, 6)
    assert.equal(snapshot.number, '6')
    assert.equal(container.querySelector('input[type="number"]') === number, true)
    assert.equal(document.activeElement === number, true)
  })
})

test('target query resets on identity change in the parent layout observation before passive effects', async () => {
  await mounted(async ({ container, input, external, observed }) => {
    await input('#speed-coverage-target-search', '일반 최속')
    assert.equal(container.querySelector('#speed-coverage-target-search').value, '일반 최속')
    const search = container.querySelector('#speed-coverage-target-search')
    search.focus()
    const first = observed.length
    const snapshot = await external({ referenceNature: 'neutral' })
    assert.equal(observed.length, first + 1)
    assert.equal(snapshot.state.referenceNature, 'neutral')
    assert.equal(snapshot.query, '')
    assert.equal(container.querySelector('#speed-coverage-target-search') === search, true)
    assert.equal(document.activeElement === search, true)
  })
})

test('invalid raw effort survives unrelated rerenders but a real external effort change replaces it', async () => {
  await mounted(async ({ container, input, external, presentation, setAccept }) => {
    const number = container.querySelector('input[type="number"]')
    for (const draft of ['', '33']) {
      await input('input[type="number"]', draft)
      assert.equal(number.value, draft)
      await external({ query: draft })
      await presentation({ language: 'en', rows: rows.slice() })
      await external({ referenceKey: draft ? 'garchomp' : 'venusaur', referenceNature: draft ? 'boost' : 'neutral' })
      assert.equal(number.value, draft)
      assert.equal(number.getAttribute('aria-invalid'), 'true')
      assert.equal(container.querySelector('.speed-coverage-summary'), null)
    }
    await external({ referenceEffort: 5 })
    assert.equal(number.value, '5')
    assert.equal(number.getAttribute('aria-invalid'), 'false')
    assert.equal(container.querySelector('input[type="number"]') === number, true)
    setAccept(false)
    await input('input[type="number"]', '8')
    await presentation({ language: 'ko', rows: rows.slice() })
    assert.equal(number.value, '8')
    assert.equal(number.getAttribute('aria-invalid'), 'false')
  })
})

test('target query persists within an interval and resets for nature, key, interval and invalid-to-valid identities', async () => {
  await mounted(async ({ container, external, presentation, input }) => {
    const query = () => container.querySelector('#speed-coverage-target-search')?.value
    const type = value => input('#speed-coverage-target-search', value)
    await type('foo')
    await external({ query: 'same identity' })
    await presentation({ language: 'en', rows: rows.slice() })
    assert.equal(query(), 'foo')
    const firstGroup = container.querySelector('tr.is-current').dataset.effortStart
    const sameInterval = container.querySelector('tr.is-current').dataset.effortEnd
    assert.notEqual(sameInterval, firstGroup)
    await external({ referenceEffort: Number(sameInterval) })
    assert.equal(query(), 'foo')
    const other = [...container.querySelectorAll('tr[data-effort-start]')].find(row => row.dataset.effortStart !== firstGroup).dataset.effortStart
    await external({ referenceEffort: Number(other) })
    assert.equal(query(), '')
    await type('bar')
    await external({ referenceEffort: Number(firstGroup) })
    assert.equal(query(), '')
    await type('button')
    await act(async () => container.querySelector('tr.is-current .speed-coverage-show-targets').click())
    assert.equal(query(), '')
    await type('baz')
    await external({ referenceNature: 'neutral' })
    assert.equal(query(), '')
    await type('key')
    await external({ referenceKey: 'garchomp' })
    assert.equal(query(), '')
    await type('return')
    await external({ referenceKey: 'starmie' })
    assert.equal(query(), '')
    await type('invalid')
    await input('input[type="number"]', '33')
    assert.equal(query(), undefined)
    await external({ referenceEffort: 1 })
    assert.equal(query(), '')
  })
})
