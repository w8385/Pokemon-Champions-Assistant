import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { createSsrServer } from '../../support/ssrServer.mjs'
import React from 'react'
import { Window } from 'happy-dom'

const source = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const memberSource = readFileSync(new URL('../../../src/features/party/PartyMemberCard.tsx', import.meta.url), 'utf8')
const quickSource = readFileSync(new URL('../../../src/features/damage/QuickSideCard.tsx', import.meta.url), 'utf8')
const opponentsSource = readFileSync(new URL('../../../src/features/single/OpponentsPickView.tsx', import.meta.url), 'utf8')
const overviewSource = readFileSync(new URL('../../../src/shared/display/PokemonCardOverview.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const names = ['applyMoveToSlot', 'selectMoveOption', 'commitEditorMove', 'selectSampleMoveOption', 'applySampleCandidateMove']
const declarations = new Map()
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name && names.includes(node.name.getText(ast))) declarations.set(node.name.getText(ast), node.getText(ast))
  ts.forEachChild(node, visit)
}
visit(ast)
assert.deepEqual([...declarations.keys()].sort(), [...names].sort())
const callbacks = ts.transpileModule(declarations.values().toArray().map(declaration => `const ${declaration};`).join('\n') + '\nglobalThis.handlers = { ' + names.join(', ') + ' }', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

async function fixture(key, initial) {
  const server = await createSsrServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const provider = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts')
    const pool = await provider.loadFormLearnset(key)
    const state = { party: { [key]: [...initial] }, sample: [...initial], opponents: [{ key, revealedMoves: [...initial.filter(Boolean)] }], notice: null, draft: null, focus: null }
    const set = field => update => { state[field] = typeof update === 'function' ? update(state[field]) : update }
    const context = vm.createContext({
      ...provider, movePoolByKey: { [key]: pool }, sampleMovePool: pool, sampleForge: { key }, sampleRegisteredMoves: [...initial],
      confirmedMovesByKey: state.party, setConfirmedMovesByKey: set('party'), setSampleLockedMoves: set('sample'),
      setMoveCommitNotice: set('notice'), setMoveInputDraft: set('draft'), setActiveMoveField: set('focus'),
      setConfirmedMoveSlot: (owner, slot, value) => { const next = [...state.party[owner]]; next[slot] = value; state.party = { ...state.party, [owner]: next } },
      normalizeMoveSlots: moves => {
        const normalized = moves.slice(0, 4).map(value => value.trim())
        while (normalized.length && !normalized[normalized.length - 1]) normalized.pop()
        return normalized
      },
      nextOpenMoveSlot: () => null, focusSampleSlot: slot => { state.focus = slot },
      oppMember: state.opponents[0], oppMovePool: pool, selectedOpp: 0, opponents: state.opponents, setOpponents: set('opponents'), setOpponentMoveNotice: set('opponentNotice'),
    })
    vm.runInContext(callbacks, context)
    return { state, pool, handlers: context.handlers, key, close: () => server.close() }
  } catch (error) { await server.close(); throw error }
}

const slots = values => [...values]

test('Party recommendation cannot overwrite a recorded move with an outside-snapshot candidate', async () => {
  const f = await fixture('ninetales-alolan', ['오래된 원문', '', '아쿠아제트', ''])
  try {
    const original = slots(f.state.party[f.key])
    f.handlers.applyMoveToSlot(f.key, '화염방사', 0)
    assert.deepEqual(f.state.party[f.key], original)
    assert.deepEqual({ ...f.state.notice }, { key: f.key, slotIdx: 0, scope: 'party' })
  } finally { await f.close() }
})

test('Builder curated candidate cannot replace recorded raw slot with unrecognized recommendation', async () => {
  const f = await fixture('mega-lopunny', ['이전 기록', '', '', ''])
  try {
    f.handlers.applySampleCandidateMove('속이다', 0)
    assert.deepEqual(f.state.sample, ['이전 기록', '', '', ''])
    assert.deepEqual({ ...f.state.notice }, { key: f.key, slotIdx: 0, scope: 'sample' })
  } finally { await f.close() }
})

test('all explicit choices share source identity gate; valid learned Aqua Jet enters selected slot', async () => {
  const f = await fixture('starmie', ['이전 기록', '', '', ''])
  try {
    f.handlers.applyMoveToSlot(f.key, '아쿠아제트', 2)
    assert.equal(f.state.party[f.key][2], '아쿠아제트')
    f.handlers.applySampleCandidateMove('아쿠아제트', 1)
    assert.equal(f.state.sample[1], '아쿠아제트')
    f.handlers.selectMoveOption(f.key, 0, '화염방사')
    assert.equal(f.state.party[f.key][0], '이전 기록')
    f.handlers.selectSampleMoveOption(0, '화염방사')
    assert.equal(f.state.sample[0], '이전 기록')
    f.handlers.selectMoveOption(f.key, 0, '이전 기록')
    assert.equal(f.state.party[f.key][0], '이전 기록')
  } finally { await f.close() }
})

test('Party recommendation fills the first sparse slot instead of replacing a later move', async () => {
  const f = await fixture('starmie', ['', '냉동빔', '', '10만볼트'])
  try {
    f.handlers.applyMoveToSlot(f.key, '아쿠아제트')
    assert.deepEqual(slots(f.state.party[f.key]), ['아쿠아제트', '냉동빔', '', '10만볼트'])
  } finally { await f.close() }
})

test('Party recommendation keeps the canonical trimmed shape after filling an empty build', async () => {
  const f = await fixture('starmie', [])
  try {
    f.handlers.applyMoveToSlot(f.key, '아쿠아제트')
    assert.deepEqual(slots(f.state.party[f.key]), ['아쿠아제트'])
  } finally { await f.close() }
})

test('removing a Party recommendation preserves every other sparse slot', async () => {
  const f = await fixture('starmie', ['아쿠아제트', '', '냉동빔'])
  try {
    f.handlers.applyMoveToSlot(f.key, '아쿠아제트')
    assert.deepEqual(slots(f.state.party[f.key]), ['', '', '냉동빔'])
  } finally { await f.close() }
})

test('opponent usage and picker callback cannot add unverified move while retaining revealed history', async () => {
  const dom = new Window({ url: 'http://localhost/' })
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'localStorage', 'IS_REACT_ACT_ENVIRONMENT']
  const saved = Object.fromEntries(keys.map(key => [key, globalThis[key]]))
  for (const key of keys) if (key === 'navigator') Object.defineProperty(globalThis, key, { configurable: true, value: dom.navigator }); else globalThis[key] = key === 'IS_REACT_ACT_ENVIRONMENT' ? true : key === 'localStorage' ? dom.localStorage : dom[key]
  const { createRoot } = await import('react-dom/client')
  const server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, appType: 'custom', logLevel: 'silent' })
  let root, node
  try {
    const { useOpponentEntries } = await server.ssrLoadModule('/src/features/single/useOpponentEntries.ts')
    const { loadFormLearnset } = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts')
    const pool = await loadFormLearnset('ninetales-alolan')
    const empty = () => ({ key: '', item: '', ability: '', notes: '', revealedMoves: [], picked: false, hpEv: 0, defenseEv: 0, spDefenseEv: 0, speedEv: 0, natureBoost: false, scarf: false, speedStage: 0, defenseNature: 1, spDefenseNature: 1 })
    const initial = [{ ...empty(), key: 'ninetales-alolan', revealedMoves: ['오래된 원문'] }, ...Array.from({ length: 5 }, empty)]
    let state
    const props = { initialOpponents: initial, initialSelectedOpp: 0, emptyOpponents: Array.from({ length: 6 }, empty), siteLanguage: 'ko', resolveSpeciesKey: () => null, resolveAbilityInput: () => '', movePoolByKey: { 'ninetales-alolan': pool }, onCloseOpponentItem() {}, onDismissOpponentItem() {}, onFocusOpponentItem() {}, onCloseOpponentMove() {} }
    function Harness() { state = useOpponentEntries(props); return null }
    node = dom.document.createElement('div'); dom.document.body.append(node); root = createRoot(node)
    await React.act(async () => root.render(React.createElement(Harness)))
    await React.act(async () => assert.equal(state.addOpponentRevealedMove('화염방사'), false))
    assert.deepEqual(state.opponents[0].revealedMoves, ['오래된 원문'])
    await React.act(async () => assert.equal(state.addOpponentRevealedMove(pool.moves[0].name), true))
    assert.deepEqual(state.opponents[0].revealedMoves, ['오래된 원문', pool.moves[0].name])
  } finally {
    if (root) await React.act(async () => root.unmount())
    node?.remove(); await server.close(); await Promise.resolve(); dom.close()
    for (const [key, value] of Object.entries(saved)) if (key === 'navigator') Object.defineProperty(globalThis, key, { configurable: true, value }); else if (value === undefined) delete globalThis[key]; else globalThis[key] = value
  }
})

test('every selectable usage rail is projected through the shared exact-form gate', () => {
  assert.match(source, /<PartyView\b/)
  const projections = [
    [memberSource, /eligibleMoveRecommendations\(usageTopMovesForKey\(member\.key\), memberMovePool\)/],
    [quickSource, /eligibleMoveRecommendations\(usageTopMovesForKey\(entry\.key\), pools\[entry\.key\]\)/],
    [opponentsSource, /eligibleMoveRecommendations\(usageTopMovesForKey\(oppMember\.key\), oppMovePool\)/],
    [source, /eligibleMoveRecommendations\(usageTopMovesForKey\(oppMember\.key\), oppMovePool\)/],
    [source, /eligibleMoveRecommendations\(usageTopMovesForKey\(sampleForge\.key\), sampleMovePool\)/],
    [source, /eligibleMoveRecommendations\(usageTopMovesForKey\(entry\.member\.key\), entry\.reverse\.opponentPool\)/],
  ]
  for (const [owner, projection] of projections) assert.match(owner, projection)
  assert.equal((source.match(/eligibleMoveRecommendations\(usageTopMovesForKey/g) ?? []).length, 3)
  assert.match(overviewSource, /disabled=\{move\.disabled\}/)
  assert.match(overviewSource, /aria-label=\{move\.ariaLabel \?\? move\.name\}/)
  assert.match(overviewSource, /title=\{move\.title\}/)
})

test('pending, missing and failed pools reject recommendations, while an evidenced alias normalizes only on explicit choice', async () => {
  const server = await createSsrServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const { resolveEligibleMoveInput, eligibleMoveRecommendations, loadFormLearnset, commitRecordedMoveInput } = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts')
    const pool = await loadFormLearnset('mega-lopunny')
    assert.equal(resolveEligibleMoveInput('속이다', pool), null)
    assert.equal(resolveEligibleMoveInput('로우킥', pool), '안다리걸기')
    assert.deepEqual([...eligibleMoveRecommendations(['속이다', '로우킥', '안다리걸기', '화염방사'], pool)], ['안다리걸기'])
    for (const status of ['loading', 'missing', 'load-error', 'legacy-unverified']) {
      assert.equal(resolveEligibleMoveInput('안다리걸기', { status, moves: pool.moves }), null, status)
    }
    assert.equal(commitRecordedMoveInput('로우킥', '로우킥', pool), '로우킥')
    assert.equal(commitRecordedMoveInput('', '로우킥', undefined), '')
  } finally { await server.close() }
})
