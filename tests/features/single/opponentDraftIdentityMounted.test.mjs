import test from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'
import React from 'react'

const keys = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']
const globals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
let dom, server
const mounts = new Set()
const cleanupErrors = []
try {
  dom = new Window({ url: 'http://localhost/#/single' })
  for (const key of keys) {
    const value = key === 'IS_REACT_ACT_ENVIRONMENT' ? true : key === 'window' ? dom : dom[key]
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { createRoot } = await import('react-dom/client')
  const { act } = React
  server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'silent' })
  const { useOpponentEntries } = await server.ssrLoadModule('/src/features/single/useOpponentEntries.ts')
  const { searchDisplayLabel } = await server.ssrLoadModule('/src/shared/display/formatters.ts')
  const empty = () => ({ key: '', item: '', ability: '', notes: '', revealedMoves: [], picked: false, hpEv: 0, defenseEv: 0, spDefenseEv: 0, speedEv: 0, natureBoost: false, scarf: false, speedStage: 0, defenseNature: 1, spDefenseNature: 1 })
  const rows = (...keys) => keys.map(key => ({ ...empty(), key }))
  const mount = async ({ entries = rows('garchomp', 'starmie'), selected = 0, language = 'ko' } = {}) => {
    const node = dom.document.createElement('div')
    dom.document.body.append(node)
    const root = createRoot(node)
    const commits = []
    let state
    const props = { initialOpponents: entries, initialSelectedOpp: selected, emptyOpponents: Array.from({ length: 6 }, empty), siteLanguage: language, resolveSpeciesKey: () => null, resolveAbilityInput: (_options, raw) => raw, movePoolByKey: {}, onCloseOpponentItem() {}, onDismissOpponentItem() {}, onFocusOpponentItem() {}, onCloseOpponentMove() {} }
    function Harness() {
      state = useOpponentEntries(props)
      React.useLayoutEffect(() => {
        commits.push({ selected: state.selectedOpp, search: [...state.opponentSearch], items: [...state.opponentItemDrafts], abilities: [...state.opponentAbilityDrafts], move: state.opponentMoveDraft, calcMove: state.calcOpponentMoveDraft })
      })
      return null
    }
    const app = { get state() { return state }, commits, props, async close() { await act(async () => root.unmount()); node.remove(); mounts.delete(app) } }
    mounts.add(app)
    try { await act(async () => root.render(React.createElement(Harness))) } catch (error) { await app.close(); throw error }
    return app
  }
  const update = async (app, action) => { await act(async () => action(app.state)) }

  await test('initial invalid numeric selection and raw draft growth settle before the first committed layout', async () => {
    for (const invalid of [NaN, -1, 1.5, 99]) {
      const app = await mount({ entries: rows('garchomp', 'starmie', '', 'pikachu'), selected: invalid })
      try {
        assert.equal(app.commits[0].selected, 0, `first commit for ${invalid}`)
        assert.equal(app.commits[0].search.length, 4)
        assert.equal(app.commits[0].items.length, 4)
        assert.equal(app.commits[0].abilities.length, 4)
        assert.equal(app.state.selectedOpp, 0)
      } finally { await app.close() }
    }
    const app = await mount({ entries: rows('garchomp', 'starmie'), selected: 0 })
    try {
      await update(app, state => {
        state.setOpponentSearch(['', 'raw-prefix'])
        state.setOpponentItemDrafts(['', 'unknown-item'])
        state.setOpponentAbilityDrafts(['', 'unknown-ability'])
      })
      await update(app, state => state.importOpponentEntries(rows('garchomp', 'starmie', '', 'pikachu'), 0, 'ko'))
      const beforeRawChange = app.commits.length
      await update(app, state => {
        state.setOpponentSearch(Object.assign(['', 'raw-prefix'], { 3: 'raw-tail' }))
        state.setOpponentItemDrafts(Object.assign(['', 'unknown-item'], { 3: 'raw-tail-item' }))
        state.setOpponentAbilityDrafts(Object.assign(['', 'unknown-ability'], { 3: 'raw-tail-ability' }))
        state.setOpponentField(0, { notes: 'same-key update' })
      })
      for (const commit of app.commits.slice(beforeRawChange)) {
        assert.equal(commit.search.length, 4)
        assert.equal(commit.items.length, 4)
        assert.equal(commit.abilities.length, 4)
      }
      assert.deepEqual(app.state.opponentSearch.slice(0, 2), ['', 'raw-prefix'])
      assert.deepEqual(app.state.opponentItemDrafts.slice(0, 2), ['', 'unknown-item'])
      assert.deepEqual(app.state.opponentAbilityDrafts.slice(0, 2), ['', 'unknown-ability'])
      assert.equal(app.state.opponentSearch[2], '')
      assert.equal(app.state.opponentSearch[3], 'raw-tail')
      assert.equal(app.state.opponentItemDrafts[3], 'raw-tail-item')
      assert.equal(app.state.opponentAbilityDrafts[3], 'raw-tail-ability')
      await update(app, state => state.importOpponentEntries(rows('garchomp'), 0, 'ko'))
      assert.equal(app.state.opponentSearch.length, 1)
      await update(app, state => state.importOpponentEntries(rows('garchomp', 'starmie'), 0, 'ko'))
      assert.notEqual(app.state.opponentSearch[1], 'raw-prefix', 'truncated drafts do not return on regrowth')
    } finally { await app.close() }
  })

  await test('selected slot and key changes clear both move drafts before layout, including equal-key slots and invalid selection', async () => {
    const app = await mount({ entries: rows('garchomp', 'garchomp'), selected: 0 })
    try {
      await update(app, state => { state.setOpponentMoveDraft('first'); state.setCalcOpponentMoveDraft('second') })
      const change = async (action, selected) => {
        const before = app.commits.length
        await update(app, action)
        const commits = app.commits.slice(before)
        assert.ok(commits.length)
        for (const commit of commits) {
          assert.equal(commit.selected, selected)
          assert.deepEqual([commit.move, commit.calcMove], ['', ''])
        }
      }
      await change(state => state.setSelectedOpp(1), 1)
      await update(app, state => { state.setOpponentMoveDraft('third'); state.setCalcOpponentMoveDraft('fourth') })
      await change(state => state.setSelectedOpp(0), 0)
      await update(app, state => { state.setOpponentMoveDraft('fifth'); state.setCalcOpponentMoveDraft('sixth') })
      await change(state => state.setSelectedOpp(99), 0)
      await update(app, state => { state.setOpponentMoveDraft('seventh'); state.setCalcOpponentMoveDraft('eighth') })
      await change(state => state.setOpponentField(0, { key: 'starmie' }), 0)
    } finally { await app.close() }
  })

  await test('same identity and language edits retain independent drafts and native setter identity', async () => {
    const app = await mount()
    try {
      const setterKeys = ['setSelectedOpp', 'setOpponentSearch', 'setOpponentItemDrafts', 'setOpponentAbilityDrafts', 'setOpponentMoveDraft', 'setCalcOpponentMoveDraft']
      const setters = setterKeys.map(key => app.state[key])
      await update(app, state => { state.setOpponentMoveDraft('typed'); state.setCalcOpponentMoveDraft('calculated') })
      await update(app, state => state.setOpponentField(0, { notes: 'raw notes', item: 'unknown-item', revealedMoves: ['raw', '', 'other'], picked: true }))
      app.props.siteLanguage = 'en'
      const beforeLanguage = app.commits.length
      await act(async () => {
        app.state.setOpponentSearch([''])
        app.state.setOpponentItemDrafts(['unknown-item'])
        app.state.setOpponentAbilityDrafts(['unknown-ability'])
      })
      assert.ok(app.commits.length > beforeLanguage)
      for (const commit of app.commits.slice(beforeLanguage)) {
        assert.deepEqual(commit.search, ['', searchDisplayLabel('starmie', 'en')])
        assert.deepEqual(commit.items, ['unknown-item', ''])
        assert.deepEqual(commit.abilities, ['unknown-ability', ''])
      }
      assert.deepEqual([app.state.opponentMoveDraft, app.state.calcOpponentMoveDraft], ['typed', 'calculated'])
      assert.deepEqual(app.state.opponents[0].revealedMoves, ['raw', '', 'other'])
      assert.deepEqual([app.state.opponents[0].notes, app.state.opponents[0].item, app.state.opponents[0].picked], ['raw notes', 'unknown-item', true])
      assert.deepEqual(setterKeys.map(key => app.state[key]), setters)
      await update(app, state => state.importOpponentEntries(rows('garchomp', 'starmie'), 0, 'en'))
      assert.deepEqual([app.state.opponentMoveDraft, app.state.calcOpponentMoveDraft], ['typed', 'calculated'])
    } finally { await app.close() }
  })
} finally {
  for (const app of mounts) { try { await app.close() } catch (error) { cleanupErrors.push(error) } }
  try { if (server) await server.close() } finally {
    try { if (dom) await dom.happyDOM.abort() } finally {
      try { if (dom) dom.close() } finally {
        for (const [key, descriptor] of globals) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor)
          else delete globalThis[key]
        }
      }
    }
  }
}
if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'Failed to unmount all opponent test roots')
