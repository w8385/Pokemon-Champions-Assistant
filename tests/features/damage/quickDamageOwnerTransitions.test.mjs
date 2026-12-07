import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const descriptors = () => new Map(['window', 'document', 'localStorage', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))

test('native Quick draft owner reconciles each seed before commit and notifies only semantic identities', async () => {
  const previous = descriptors()
  const browser = new Window({ url: 'http://localhost/' })
  const errors = []
  let server, root, host
  try {
    for (const [name, value] of Object.entries({ window: browser, document: browser.document, localStorage: browser.localStorage, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
    server = await createSsrServer({ appType: 'custom' })
    const catalog = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
    await Promise.all([catalog.loadUsageTopMovesByKey(), catalog.loadMoveMetaByName()])
    const [{ useQuickDamageState }, { quickBlank }, { writeDraft, readDraft }] = await Promise.all([
      server.ssrLoadModule('/src/features/damage/useQuickDamageState.ts'),
      server.ssrLoadModule('/src/features/damage/quickModel.ts'),
      server.ssrLoadModule('/src/adapters/persistence/comparisonDraftState.ts'),
    ])
    const { createRoot } = await import('react-dom/client')
    const seed = (key, moves = ['', '', '', '']) => ({ ...quickBlank(), key, moves })
    const a = seed('rotom', ['', '', '', 'Thunderbolt'])
    const b = seed('garchomp', ['', 'Earthquake', '', ''])
    const d = seed('pikachu')
    const d2 = seed('rotom')
    const draft = { ...d, key: 'garchomp', moves: ['', '', 'Earthquake', ''] }
    assert.equal(writeDraft(browser.localStorage, 'defender', 1, d, draft, new Set(['key'])), true)
    const seen = [], notices = []
    let current
    function Observer(props) {
      current = useQuickDamageState(props)
      React.useLayoutEffect(() => { seen.push([current.model.attacker.key, current.model.defender.key, current.model.dirty.defender.has('key')]) })
      return null
    }
    host = browser.document.createElement('div'); browser.document.body.append(host)
    root = createRoot(host)
    const props = (left, right, revision = 0) => ({ language: 'en', tooltipForMove: () => ({}), comparisonMode: true, comparisonSlots: [0, 1], initialSides: [left, right], opponentResetRevision: revision, onDraftIdentity: (side, key) => notices.push([side, key]) })
    await act(async () => root.render(React.createElement(Observer, props(a, d))))
    assert.deepEqual(notices, [['defender', 'garchomp']])
    assert.deepEqual(seen.at(-1), ['rotom', 'garchomp', true])
    assert.deepEqual(current.model.selected, { side: 'attacker', index: 3 })
    await act(async () => {
      current.commands.setDefender(previous => ({ ...previous, item: 'leftovers' }))
      current.commands.markDirty('defender', 'item')
    })
    await act(async () => root.render(React.createElement(Observer, props({ ...a }, { ...d }))))
    assert.equal(current.model.defender.item, 'leftovers', 'equal-value seed objects do not erase live edits')
    assert.deepEqual(notices, [['defender', 'garchomp']])
    assert.equal(readDraft(browser.localStorage, 'defender', 1, d)?.side.item, 'leftovers')
    seen.length = 0
    await act(async () => root.render(React.createElement(Observer, props(b, d))))
    assert.equal(seen[0][0], 'garchomp', 'old seed must not commit as a visible state')
    assert.equal(current.model.defender.item, 'leftovers', 'opposite dirty card survives pair reset')
    assert.deepEqual(current.model.selected, { side: 'attacker', index: 1 })
    assert.deepEqual(notices, [['defender', 'garchomp'], ['attacker', '']])
    await act(async () => root.render(React.createElement(Observer, props(a, d))))
    assert.equal(current.model.attacker.key, 'rotom')
    assert.deepEqual(notices.at(-1), ['attacker', ''])
    await act(async () => root.render(React.createElement(Observer, props(a, d2))))
    assert.equal(current.model.defender.key, 'rotom')
    assert.deepEqual(notices.at(-1), ['defender', ''])
    await act(async () => {
      current.commands.setDefender(previous => ({ ...previous, item: 'leftovers' }))
      current.commands.markDirty('defender', 'item')
    })
    assert.equal(readDraft(browser.localStorage, 'defender', 1, d2)?.side.item, 'leftovers')
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 1))))
    assert.equal(current.model.defender.item, '')
    assert.equal(current.model.defender.key, 'rotom')
    assert.equal(current.model.dirty.defender.size, 0)
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 0))))
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 1))))
    assert.equal(current.model.defender.key, 'rotom')
    assert.equal(readDraft(browser.localStorage, 'defender', 1, d2), null)
    await act(async () => {
      current.commands.setAttackerSearch('live-search')
      current.commands.setDrafts({ 'attacker-0': 'live-move' })
      current.commands.setModalSide('attacker')
    })
    const noticesBeforeModeChange = notices.length
    await act(async () => root.render(React.createElement(Observer, { ...props(a, d2, 1), comparisonMode: false })))
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 1))))
    assert.equal(current.model.attackerSearch, 'live-search', 'mode-only return with unchanged seeds preserves the live search')
    assert.equal(current.model.drafts['attacker-0'], 'live-move')
    assert.equal(current.model.modalSide, 'attacker')
    assert.equal(notices.length, noticesBeforeModeChange, 'mode-only return does not reseed either card')
    const noticesBeforeAbsentSeed = notices.length
    await act(async () => root.render(React.createElement(Observer, { ...props(a, d2, 1), initialSides: undefined })))
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 1))))
    assert.equal(current.model.attacker.key, 'rotom')
    assert.equal(current.model.defender.key, 'rotom')
    assert.equal(notices.length, noticesBeforeAbsentSeed, 'temporarily absent equal seeds do not introduce another identity notification')
    const storagePrototype = Object.getPrototypeOf(browser.localStorage)
    const prototypeSetItem = Object.getOwnPropertyDescriptor(storagePrototype, 'setItem')
    assert.ok(prototypeSetItem)
    const priorSetItem = { ...prototypeSetItem, value: browser.localStorage.setItem }
    let blockedWrites = 0
    try {
      Object.defineProperty(browser.localStorage, 'setItem', { ...prototypeSetItem, value() { blockedWrites += 1; throw new Error('synthetic storage write failure') } })
      await act(async () => {
        current.commands.setDefender(previous => ({ ...previous, item: 'leftovers' }))
        current.commands.markDirty('defender', 'item')
      })
      assert.ok(blockedWrites > 0, 'real draft adapter attempted a storage write')
      assert.equal(current.model.defender.item, 'leftovers')
      assert.equal(current.model.draftStorageFailed, true)
    } finally {
      Object.defineProperty(browser.localStorage, 'setItem', priorSetItem)
    }
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 1))))
    assert.equal(current.model.draftStorageFailed, false, 'a fresh equal-content seed rerender retries a failed write')
    assert.equal(readDraft(browser.localStorage, 'defender', 1, d2)?.side.item, 'leftovers')
    await act(async () => root.render(React.createElement(Observer, { ...props(a, d2, 1), comparisonMode: false })))
    await act(async () => root.render(React.createElement(Observer, props(a, d2, 1))))
    assert.equal(current.model.draftStorageFailed, false, 'mode reentry retries the failed write instead of caching failure as success')
    assert.equal(readDraft(browser.localStorage, 'defender', 1, d2)?.side.item, 'leftovers')
  } catch (error) {
    errors.push(error)
  } finally {
    try { if (root) await act(async () => root.unmount()) } catch (error) { errors.push(error) }
    try { host?.remove() } catch (error) { errors.push(error) }
    try { await server?.close() } catch (error) { errors.push(error) }
    try { await browser.happyDOM.close() } catch (error) { errors.push(error) }
    for (const [name, descriptor] of previous) {
      try {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else if (!Reflect.deleteProperty(globalThis, name)) errors.push(new Error(`Cannot restore global ${name}`))
      } catch (error) { errors.push(error) }
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length) throw new AggregateError(errors, 'Quick owner test and fixture cleanup failed', { cause: errors[0] })
})
