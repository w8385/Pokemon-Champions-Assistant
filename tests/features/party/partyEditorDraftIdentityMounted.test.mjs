import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const slot = (key = '', item = '') => ({ key, item, ability: '', picked: false, config: { nature: 'hardy', scarf: false, speedStage: 0 }, evs: { hp: 0, attack: 0, defense: 0, spAttack: 0, spDefense: 0, speed: 0 }, tuning: { magicNumber: 0, maxValue: 0 } })
const preset = (id, label, party) => ({ id, label, party, lockedMovesBySlot: party.map(() => []) })
const globals = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']

async function mounted(initialParty, records, party = initialParty, language = 'ko') {
  const prior = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const browser = new Window({ url: 'http://localhost/#/party' })
  let server, root, host
  async function cleanup() {
    try { if (root) await act(async () => root.unmount()) }
    finally {
      host?.remove()
      try { await browser.happyDOM.abort() }
      finally {
        try { await server?.close() }
        finally {
          try { browser.close() }
          finally {
            for (const [key, descriptor] of prior) {
              if (descriptor) Object.defineProperty(globalThis, key, descriptor)
              else delete globalThis[key]
            }
          }
        }
      }
    }
  }
  try {
    Object.assign(globalThis, { window: browser, document: browser.document, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
    const { createRoot } = await import('react-dom/client')
    server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
    const { usePartyEditor } = await server.ssrLoadModule('/src/features/party/usePartyEditor.ts')
    const { usePartyWorkspace } = await server.ssrLoadModule('/src/features/party/usePartyWorkspace.ts')
    const { PartyPresetBoard } = await server.ssrLoadModule('/src/features/party/PartyPresetBoard.tsx')
    const { searchDisplayLabel } = await server.ssrLoadModule('/src/shared/display/formatters.ts')
    const { displayItemLabel } = await server.ssrLoadModule('/src/shared/display/itemPresentation.ts')
    let owner, editor, setLanguage
    const layouts = []
    const seed = { party, savedPartyPresets: records, activePartyPresetId: records[0].id, confirmedMovesByKey: {} }
    function Probe() {
      const [lang, changeLanguage] = React.useState(language)
      setLanguage = changeLanguage
      owner = usePartyWorkspace(seed, () => {})
      editor = usePartyEditor({ initialParty, emptyParty: initialParty.map(() => slot()), workspace: owner.workspace,
        setParty: owner.setParty, selectPreset: owner.selectPreset, createPreset: owner.createPreset, renamePreset: owner.renamePreset, deletePreset: owner.deletePreset,
        language: lang, defaultNatureForKey: () => 'hardy', onSelectMy: () => {}, onPresetSelectControls: () => {}, onClearSlotControls: () => {} })
      React.useLayoutEffect(() => { layouts.push({ name: editor.partyNameDraft, boardValue: host.querySelector('.party-active-name input')?.value, search: [...editor.partySearch], items: [...editor.partyItemDrafts], id: owner.workspace.activePartyPresetId }) })
      return React.createElement(PartyPresetBoard, { editor, savedPartyPresets: owner.workspace.savedPartyPresets, activePartyPresetId: owner.workspace.activePartyPresetId,
        siteLanguage: lang, persistenceStatus: 'saved', partyImageImportBusy: false, partyImageImportStatus: '', onOpenImageImport: () => {}, onRetrySave: () => {}, onApproveOverwrite: () => {} })
    }
    host = document.createElement('div'); document.body.append(host)
    root = createRoot(host)
    await act(async () => root.render(React.createElement(Probe)))
    return {
      get owner() { return owner }, get editor() { return editor }, get layouts() { return layouts },
      nameInput() { return host.querySelector('.party-active-name input') }, setLanguage,
      searchDisplayLabel, displayItemLabel,
      async editName(value) {
        await act(async () => {
          Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, 'value').set.call(this.nameInput(), value)
          this.nameInput().dispatchEvent(new browser.Event('input', { bubbles: true }))
          this.nameInput().dispatchEvent(new browser.Event('change', { bubbles: true }))
        })
      },
      close: cleanup,
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}

test('actual board name switches before layout when preset identity changes, including equal labels and A to B to A', async () => {
  const a = [slot('pikachu')], b = [slot('charizard')]
  const scene = await mounted(a, [preset('a', 'Shared', a), preset('b', 'Shared', b)])
  try {
    const nameInput = scene.nameInput()
    await act(async () => nameInput.focus())
    await scene.editName('')
    assert.equal(scene.nameInput().value, '')
    assert.equal(scene.owner.workspace.savedPartyPresets[0].label, 'Shared')
    const firstSwitch = scene.layouts.length
    await act(async () => { scene.owner.selectPreset('b') })
    assert.equal(scene.layouts[firstSwitch].name, 'Shared')
    assert.equal(scene.layouts[firstSwitch].boardValue, 'Shared')
    assert.equal(scene.nameInput().value, 'Shared')
    assert.equal(scene.nameInput() === nameInput, true)
    assert.equal(document.activeElement === nameInput, true)
    await scene.editName('')
    const returnSwitch = scene.layouts.length
    await act(async () => { scene.owner.selectPreset('a') })
    assert.equal(scene.layouts[returnSwitch].name, 'Shared')
    await act(async () => { scene.owner.renamePreset('a', 'Renamed') })
    assert.equal(scene.layouts.at(-1).boardValue, 'Renamed')
  } finally { await scene.close() }
})

test('actual board preserves blank name across unrelated rerenders then restores persisted label on blur', async () => {
  const a = [slot('pikachu')]
  const scene = await mounted(a, [preset('a', 'First', a)])
  try {
    await scene.editName('')
    await act(async () => { scene.owner.setParty(previous => [...previous]); scene.setLanguage('en') })
    assert.equal(scene.nameInput().value, '')
    assert.equal(scene.layouts.at(-1).name, '')
    await act(async () => { scene.nameInput().focus(); scene.nameInput().blur() })
    assert.equal(scene.nameInput().value, 'First')
  } finally { await scene.close() }
})

test('layout sees newly grown slots and current-language defaults before passive effects while retaining raw drafts', async () => {
  const a = [slot('pikachu', 'unknown item')]
  const scene = await mounted(a, [preset('a', 'First', a)])
  try {
    await act(async () => { scene.editor.setPartySearch(['']); scene.editor.setPartyItemDrafts(['raw item']) })
    await act(async () => { scene.owner.setParty(previous => previous.map(member => ({ ...member, key: 'bulbasaur', item: 'changed item' }))) })
    assert.deepEqual(scene.editor.partySearch, [''])
    assert.deepEqual(scene.editor.partyItemDrafts, ['raw item'])
    const firstGrowth = scene.layouts.length
    await act(async () => { scene.setLanguage('en'); scene.owner.setParty(previous => [...previous, slot('charizard', 'another unknown item')]) })
    assert.deepEqual(scene.layouts[firstGrowth].search, ['', scene.searchDisplayLabel('charizard', 'en')])
    assert.deepEqual(scene.layouts[firstGrowth].items, ['raw item', scene.displayItemLabel('another unknown item', 'en')])
    assert.deepEqual(scene.editor.partySearch, scene.layouts.at(-1).search)
  } finally { await scene.close() }
})

test('mount reconciles initialParty against workspace; shrink discards removed slots and regrowth fills holes without changing native setters', async () => {
  const initial = [slot('pikachu'), slot('charizard'), slot('bulbasaur')]
  const active = [slot('pikachu')]
  const scene = await mounted(initial, [preset('a', 'First', active)], active)
  try {
    assert.equal(scene.layouts[0].search.length, 1)
    assert.equal(scene.layouts[0].items.length, 1)
    assert.equal(scene.layouts.at(-1).search.length, 1)
    assert.equal(scene.layouts.at(-1).items.length, 1)
    const searchSetter = scene.editor.setPartySearch, itemSetter = scene.editor.setPartyItemDrafts, nameSetter = scene.editor.setPartyNameDraft
    await act(async () => { scene.editor.setPartySearch(['raw']); scene.editor.setPartyItemDrafts(['']); scene.owner.setParty(previous => [...previous, slot('charizard')]) })
    assert.equal(scene.layouts.at(-1).search[0], 'raw')
    assert.equal(scene.layouts.at(-1).items[0], '')
    await act(async () => {
      const searches = Array(2), items = Array(2)
      searches[0] = 'raw'; items[0] = ''
      scene.editor.setPartySearch(searches); scene.editor.setPartyItemDrafts(items)
      scene.setLanguage('en'); scene.owner.setParty(previous => [...previous, slot('bulbasaur')])
    })
    assert.equal(scene.layouts.at(-1).search[1], scene.searchDisplayLabel('charizard', 'en'))
    assert.equal(scene.layouts.at(-1).items[1], scene.displayItemLabel('', 'en'))
    await act(async () => { scene.owner.setParty(previous => previous.slice(0, 1)) })
    assert.equal(scene.layouts.at(-1).search.length, 1)
    await act(async () => { scene.owner.setParty(previous => [...previous, slot('charizard')]) })
    assert.equal(scene.layouts.at(-1).search[1], scene.searchDisplayLabel('charizard', 'en'))
    assert.equal(scene.editor.setPartySearch, searchSetter)
    assert.equal(scene.editor.setPartyItemDrafts, itemSetter)
    assert.equal(scene.editor.setPartyNameDraft, nameSetter)
  } finally { await scene.close() }
})

test('explicit applyPreset and resetDrafts still replace raw values independent of passive reconciliation', async () => {
  const a = [slot('pikachu')], b = [slot('charizard')]
  const scene = await mounted(a, [preset('a', 'First', a), preset('b', 'Second', b)])
  try {
    await act(async () => { scene.editor.setPartySearch(['raw']); scene.editor.setPartyItemDrafts(['raw item']); assert.equal(scene.editor.applyPartyPreset('b'), true) })
    assert.deepEqual(scene.editor.partySearch, [scene.searchDisplayLabel('charizard', 'ko')])
    assert.deepEqual(scene.editor.partyItemDrafts, [scene.displayItemLabel('', 'ko')])
    await act(async () => { scene.editor.setPartySearch(['again']); scene.editor.resetDrafts(a) })
    assert.deepEqual(scene.editor.partySearch, [scene.searchDisplayLabel('pikachu', 'ko')])
  } finally { await scene.close() }
})
