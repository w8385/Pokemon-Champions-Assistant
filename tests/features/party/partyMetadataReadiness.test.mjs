import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createSsrServer } from '../../support/ssrServer.mjs'

const require = createRequire(new URL('../../../package.json', import.meta.url))
const React = require('react')
const { createRoot } = require('react-dom/client')
const { Window } = require('happy-dom')
const noop = () => {}

test('actual PartyView manually rerendered with identical party props rederives coverage after catalog load', async () => {
  const originals = Object.fromEntries(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  const errors = []
  let server, window, root
  try {
    server = await createSsrServer()
    window = new Window({ url: 'https://offline.invalid/' })
    Object.defineProperty(globalThis, 'window', { configurable: true, value: window })
    Object.defineProperty(globalThis, 'document', { configurable: true, value: window.document })
    Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true })
    const container = window.document.createElement('div')
    window.document.body.append(container)
    root = createRoot(container)
    const { PartyView } = await server.ssrLoadModule('/src/features/party/PartyView.tsx')
    const catalog = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
    const row = (await server.ssrLoadModule('/src/adapters/catalog/roster.ts')).indexByKey.get('simipour')
    assert.ok(row)
    assert.equal(Object.keys(catalog.MOVE_META_BY_NAME).length, 0, 'real producer is unloaded before the first render')
    const party = [{ key: row.key, ability: '', item: '', config: { nature: 'jolly', scarf: false, speedStage: 0 }, picked: false, evs: { hp: 0, attack: 0, defense: 0, spAttack: 0, spDefense: 0, speed: 0 }, tuning: { magicNumber: 0, maxValue: 0 } }]
    const workspace = { party, confirmedMovesByKey: { [row.key]: ['거품'] }, savedPartyPresets: [], activePartyPresetId: '' }
    const editor = { partyPresetLabelDraft: '', partyNameDraft: '', activePartyLabel: '', partySearch: '', ...Object.fromEntries(['setPartyPresetLabelDraft', 'setPartyNameDraft', 'renameActivePartyName', 'createNewParty', 'renamePartyPreset', 'applyPartyPreset', 'deletePartyPreset', 'resetPartyForFreshEntry', 'setPartySearch', 'clearPartySlot', 'selectPartySpecies'].map(k => [k, noop])) }
    const props = { workspace, editor, siteLanguage: 'en', mainSection: 'party', movePoolByKey: {}, moveSlotLabels: { slot: '', category: noop, power: '', accuracy: '', pp: '', unknown: '' }, moves: { activeMoveField: null, moveInputDraft: null, moveCommitNotice: null, setActiveMoveField: noop, setMoveInputDraft: noop, setMoveCommitNotice: noop, selectMoveOption: noop, commitEditorMove: noop, applyMoveToSlot: noop }, tooltip: { bindTooltip: () => ({}), abilityTooltipData: noop, itemTooltipData: noop, moveTooltipData: noop }, persistenceStatus: 'saved', partyImageImportBusy: false, partyImageImportStatus: '', onOpenImageImport: noop, onRetrySave: noop, onApproveOverwrite: noop, setParty: noop }

    await React.act(async () => { root.render(React.createElement(PartyView, props)) })
    const section = () => container.querySelector('.party-analysis')
    assert.ok(section())
    assert.match(section().textContent, /Loading registered move data/)
    await React.act(async () => { await catalog.loadMoveMetaByName(); root.render(React.createElement(PartyView, props)) })
    assert.doesNotMatch(section().textContent, /Loading registered move data/)
    assert.ok(Object.keys(catalog.MOVE_META_BY_NAME).length > 0)
    assert.equal(section().querySelector('.party-analysis-empty'), null, 'registered attack must no longer be unknown after real catalog load')
    assert.equal(section().querySelectorAll('.party-analysis-table').length, 2, 'real offensive coverage table after metadata load')
    assert.ok(section().querySelectorAll('.party-analysis-group')[1].querySelector('button[aria-label*="거품"][aria-label*="2×"]'), 'loaded move contributes super-effective coverage')
  } catch (error) {
    errors.push(error)
  } finally {
    try {
      if (root) await React.act(async () => root.unmount())
    } catch (error) {
      errors.push(error)
    } finally {
      try {
        if (window) await window.happyDOM.close()
      } catch (error) {
        errors.push(error)
      } finally {
        try {
          if (server) await server.close()
        } catch (error) {
          errors.push(error)
        } finally {
          for (const [key, descriptor] of Object.entries(originals)) {
            try {
              if (descriptor) Object.defineProperty(globalThis, key, descriptor)
              else if (!Reflect.deleteProperty(globalThis, key)) errors.push(new Error(`Cannot restore global ${key}`))
            } catch (error) {
              errors.push(error)
            }
          }
        }
      }
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length) throw new AggregateError(errors, 'PartyView readiness test and fixture cleanup failed')
})
