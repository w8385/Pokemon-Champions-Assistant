import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'
import { analyzePartyMatchups } from '../../../src/domain/party/partyAnalysis.ts'
import { normalizedTypeChart } from '../../../src/domain/battle/typeEffectiveness.ts'

const browser = new Window({ url: 'http://localhost/', settings: { disableJavaScriptEvaluation: true, disableCSSFileLoading: true, disableJavaScriptFileLoading: true } })
const keys = ['window', 'document', 'HTMLElement', 'Element', 'IS_REACT_ACT_ENVIRONMENT']
const originals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
Object.assign(globalThis, { window: browser, document: browser.document, HTMLElement: browser.HTMLElement, Element: browser.Element, IS_REACT_ACT_ENVIRONMENT: true })
const server = await createSsrServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
const { PartyAnalysisPanel } = await server.ssrLoadModule('/src/features/party/PartyAnalysisPanel.tsx')
test.after(async () => {
  try { await server.close() } finally {
    try { await browser.happyDOM.abort() } finally {
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete globalThis[key]
      }
    }
  }
})

const member = (moves = []) => ({ key: 'fixture', name: 'fixture', slot: 0, types: ['water'], ability: '', moves })
const attack = name => ({ name, type: 'ice', category: 'special' })
const analyzed = moves => analyzePartyMatchups([member(moves)], normalizedTypeChart)
const known = analyzed([attack('Ice Beam')])
const empty = analyzed([])
const unknown = analyzed([{ name: 'Unverified move', type: null, category: 'special' }])

async function mounted(run) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = async (analysis, loading = false, language = 'en') => {
    await act(async () => root.render(React.createElement(PartyAnalysisPanel, { analysis, loading, language })))
  }
  const button = (kind, type = 'fire') => host.querySelectorAll('.party-analysis-group')[kind === 'defense' ? 0 : 1].querySelector(`tbody tr:nth-child(${type === 'fire' ? 2 : 1}) button`)
  const detail = () => host.querySelector('.party-analysis-detail')
  const select = async (kind, type) => { await act(async () => button(kind, type).click()) }
  try { await render(known); await run({ host, render, button, detail, select }) }
  finally { await act(async () => root.unmount()); host.remove() }
}

test('loaded empty offense clears selection so returning attacks do not resurrect detail', async () => {
  await mounted(async ({ host, render, button, detail, select }) => {
    await select('offense')
    assert.equal(button('offense').getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /Ice Beam/)
    await render(empty)
    assert.match(host.querySelector('.party-analysis-empty').textContent, /No registered attack/)
    assert.equal(detail(), null)
    await render(analyzed([attack('Ice Beam')]))
    assert.equal(button('offense').getAttribute('aria-expanded'), 'false')
    assert.equal(detail(), null)
  })
})

test('loading retains selected offense and incomplete-only data does not clear it', async () => {
  await mounted(async ({ host, render, button, detail, select }) => {
    await select('offense')
    await render(empty, true)
    assert.equal(button('offense').getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /Loading registered move data/)
    assert.match(button('offense').textContent, /\?/)
    await render(unknown)
    assert.equal(button('offense').getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /Unverified move/)
    assert.equal(host.querySelector('.party-analysis-empty'), null)
    await render(known, false, 'ko')
    assert.equal(button('offense').getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /Ice Beam/)
  })
})

test('defense selection and real button focus survive offense collapse and new analysis refs', async () => {
  await mounted(async ({ render, button, detail, select }) => {
    await select('defense')
    const selectedButton = button('defense')
    selectedButton.focus()
    assert.equal(document.activeElement === selectedButton, true)
    await render(empty)
    assert.equal(button('defense') === selectedButton, true)
    assert.equal(document.activeElement === selectedButton, true)
    assert.equal(selectedButton.getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /Fire · fixture/)
    await render(analyzed([]), false, 'ja')
    assert.equal(button('defense') === selectedButton, true)
    assert.equal(selectedButton.getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /ほのお · fixture/)
    await render(analyzed([attack('Ice Beam')]))
    assert.equal(selectedButton.getAttribute('aria-expanded'), 'true')
    assert.match(detail().textContent, /Fire · fixture/)
  })
})
