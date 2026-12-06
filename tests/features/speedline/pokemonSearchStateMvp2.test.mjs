import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultSpeedLineState, parseSpeedLineState, writeSpeedLineState } from '../../../src/features/speedline/speedLineState.ts'
import { normalizeSearchText, speciesSearchCandidates, searchPokemon } from '../../../src/shared/search/pokemonSearch.ts'

const rows = [
  { key: 'charizard', name_ko: '리자몽', name_en: 'Charizard', speed: 100 },
  { key: 'mega-charizard', name_ko: '메가리자몽', name_en: 'Mega Charizard', speed: 100 },
  { key: 'rotom-wash', name_ko: '워시로토무', name_en: 'Rotom Wash', speed: 86 },
  { key: 'mr-mime', name_ko: '마임맨', name_en: 'Mr. Mime', speed: 90 },
]
test('normalization and Japanese resolver reuse existing aliases and scoring', () => {
  assert.equal(normalizeSearchText('Mr. Mime!'), 'mrmime')
  assert.ok(speciesSearchCandidates(rows[2]).includes('로토무워시'))
  assert.deepEqual(searchPokemon(rows, 'リザードン').map(r => r.key), ['charizard', 'mega-charizard'])
  assert.equal(searchPokemon(rows, '메가 리자몽')[0].key, 'mega-charizard')
  assert.deepEqual(searchPokemon(rows, 'MIME', { includeMega: false, limit: 1 }).map(r => r.key), ['mr-mime'])
  assert.deepEqual(searchPokemon(rows, 'rtw', { allowLoose: false }), [])
  assert.deepEqual(searchPokemon(rows, 'rtw', { allowLoose: true }).map(r => r.key), ['rotom-wash'])
})
test('empty search uses Korean alphabetical order without mutating caller rows or reference searches', () => {
  assert.deepEqual(searchPokemon(rows, '').map(r => r.key), ['charizard', 'mr-mime', 'mega-charizard', 'rotom-wash'])
  assert.deepEqual(rows.map(r => r.key), ['charizard', 'mega-charizard', 'rotom-wash', 'mr-mime'])
  assert.deepEqual(searchPokemon(rows, '리자몽', { includeMega: false }).map(r => r.key), ['charizard'])
  assert.deepEqual(searchPokemon(rows, '워시').map(r => r.key), ['rotom-wash'])
})
test('v1 and later omitted items default normal; explicit historical choices remain intact', () => {
  assert.equal(defaultSpeedLineState.items, 'normal')
  assert.equal(parseSpeedLineState(new URLSearchParams('slv=1&my=0&opp=1')).state.items, 'normal')
  assert.equal(parseSpeedLineState(new URLSearchParams('my=0&opp=1')).state.items, 'normal')
  for (const version of ['1', '2', '3']) {
    assert.equal(parseSpeedLineState(new URLSearchParams(`slv=${version}&view=detail&ref=charizard`)).state.items, 'normal')
    for (const items of ['normal', 'both', 'scarf']) {
      const parsed = parseSpeedLineState(new URLSearchParams(`slv=${version}&view=detail&items=${items}&ref=charizard`))
      assert.equal(parsed.state.items, items)
      assert.deepEqual(parsed.warnings, [])
      const written = new URLSearchParams()
      writeSpeedLineState(written, parsed.state)
      assert.equal(written.get('items'), items)
      assert.equal(parseSpeedLineState(written).state.items, items)
    }
  }
  assert.equal(parseSpeedLineState(new URLSearchParams('items=both&ref=charizard')).state.items, 'both')
})
test('v3 roundtrip persists committed target identity and item but never drafts or affects slots', () => {
  const params = new URLSearchParams('my=0&opp=1&other=keep')
  const state = { ...defaultSpeedLineState, referenceKey: 'unknown-reference', targetKey: 'unknown-target', targetItem: 'scarf', items: 'scarf', query: '리자몽' }
  writeSpeedLineState(params, state)
  assert.deepEqual([params.get('slv'), params.get('items'), params.get('target'), params.get('targetItem'), params.get('my'), params.get('opp'), params.get('other')], ['3', 'scarf', 'unknown-target', 'scarf', '0', '1', 'keep'])
  assert.equal(params.has('refSearch'), false)
  assert.deepEqual(parseSpeedLineState(params), { state, warnings: [] })
  writeSpeedLineState(params, { ...state, targetKey: null })
  assert.equal(params.has('target'), false)
  assert.equal(params.has('targetItem'), false)
})
test('invalid values warn and default without discarding unknown keys', () => {
  const { state, warnings } = parseSpeedLineState(new URLSearchParams('slv=2&items=bogus&target=missing&targetItem=bogus&ref=missing-ref&refEp=-1&gap=Infinity'))
  assert.deepEqual([state.items, state.targetKey, state.targetItem, state.referenceKey, state.referenceEffort, state.gap], ['normal', 'missing', 'normal', 'missing-ref', 32, 10])
  assert.deepEqual(warnings, ['refEp', 'gap', 'items', 'targetItem'])
  assert.equal(parseSpeedLineState(new URLSearchParams('slv=2&target=missing')).state.targetItem, 'normal')
  assert.deepEqual(parseSpeedLineState(new URLSearchParams('slv=4&items=scarf&target=missing')).state, defaultSpeedLineState)
})
test('orphan invalid target item warns but does not select a target', () => {
  const parsed = parseSpeedLineState(new URLSearchParams('slv=2&targetItem=invalid'))
  assert.equal(parsed.state.targetKey, null)
  assert.equal(parsed.state.targetItem, 'normal')
  assert.deepEqual(parsed.warnings, ['targetItem'])
})
