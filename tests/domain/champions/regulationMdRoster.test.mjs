import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dataSourcePolicy } from '../../../src/domain/champions/dataSources.ts'

const roster = JSON.parse(readFileSync(new URL('../../../src/canonical-data/champions/pokemon_champions_verified_data.json', import.meta.url), 'utf8'))
const learnsets = JSON.parse(readFileSync(new URL('../../../src/canonical-data/champions/dexGameLearnsets.json', import.meta.url), 'utf8'))
const spriteHashes = JSON.parse(readFileSync(new URL('../../../src/assets/championSpriteHashes.json', import.meta.url), 'utf8'))
const byKey = new Map(roster.rows.map(row => [row.key, row]))

const addedBaseKeys = [
  'grumpig', 'flygon', 'zangoose', 'seviper', 'kecleon', 'regirock', 'regice', 'registeel',
  'latias', 'latios', 'porygon-z', 'heatran', 'regigigas', 'cryogonal', 'cobalion', 'terrakion',
  'virizion', 'greninja-battle-bond', 'regieleki', 'regidrago', 'grafaiai', 'flamigo', 'dondozo',
  'tatsugiri', 'tatsugiri-droopy', 'tatsugiri-stretchy',
]
const addedMegaKeys = [
  'mega-latias', 'mega-latios', 'mega-heatran',
  'mega-tatsugiri-curly', 'mega-tatsugiri-droopy', 'mega-tatsugiri-stretchy',
]

test('canonical roster is the dated official Regulation M-D snapshot', () => {
  assert.deepEqual(roster.regulation, {
    id: 'M-D',
    startsAt: '2026-12-02T02:00:00.000Z',
    endsAt: '2027-03-03T01:59:00.000Z',
    rosterUrl: 'https://web-view.app.pokemonchampions.jp/battle/pages/events/rs179440087330payxlf/ja/pokemon.html',
    itemUrl: 'https://web-view.app.pokemonchampions.jp/battle/pages/events/rs179440087330payxlf/ja/item.html',
    noticeUrl: 'https://champions-news.pokemon-home.com/ko/page/878.html',
  })
  assert.equal(roster.rows.length, 364)
  assert.equal(new Set(roster.rows.map(row => row.key)).size, 364)
  assert.equal(roster.rows.filter(row => row.key.startsWith('mega-')).length, 87)
  assert.equal(roster.rows.filter(row => !row.key.startsWith('mega-')).length, 277)
  for (const key of [...addedBaseKeys, ...addedMegaKeys]) assert.ok(byKey.has(key), key)
})

test('new exact forms keep their source identities, stats, and abilities', () => {
  assert.equal(learnsets.forms['greninja-battle-bond'].primaryId, '0658001')
  assert.deepEqual(byKey.get('greninja-battle-bond').abilities, ['battle-bond'])
  assert.deepEqual(byKey.get('mega-latias').abilities, ['levitate'])
  assert.deepEqual(byKey.get('mega-latios').abilities, ['levitate'])
  assert.deepEqual(byKey.get('mega-heatran').abilities, ['water-compaction'])
  assert.equal(byKey.get('mega-heatran').spAttack, 175)
  for (const [key, primaryId] of [
    ['mega-tatsugiri-curly', '0978003'],
    ['mega-tatsugiri-droopy', '0978004'],
    ['mega-tatsugiri-stretchy', '0978005'],
  ]) {
    assert.equal(learnsets.forms[key].primaryId, primaryId, key)
    assert.deepEqual(byKey.get(key).abilities, ['special-order'], key)
    assert.equal(byKey.get(key).speed, 92, key)
  }
})

test('every M-D roster row has a checked sprite hash without refreshing old assets', () => {
  assert.equal(spriteHashes.length, 364)
  assert.deepEqual(new Set(spriteHashes.map(entry => entry.key)), new Set(roster.rows.map(row => row.key)))
  for (const entry of spriteHashes) assert.match(entry.hash, /^[0-9a-f]{60}$/, entry.key)
})

test('usage suggestions remain explicitly labeled as the older M-B snapshot', () => {
  assert.match(dataSourcePolicy.usageTopMoves.caveat, /M-3·레귤레이션 M-B/)
  assert.match(dataSourcePolicy.usageTopMoves.caveat, /재스크랩하지 않았/)
})
