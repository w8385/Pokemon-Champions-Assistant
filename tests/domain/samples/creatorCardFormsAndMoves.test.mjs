import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sourceBackedCardAbility } from '../../../src/domain/samples/creatorCardAbility.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const app = read('../../../src/App.tsx')
const card = read('../../../src/shared/display/PokemonCardOverview.tsx')
const member = read('../../../src/features/party/PartyMemberCard.tsx')
const helpers = read('../../../src/shared/display/entryHelpers.tsx')
const catalog = read('../../../src/domain/samples/creatorSampleLibrary.ts')
const moveMeta = JSON.parse(read('../../../src/canonical-data/champions/championsLearnedMoveMeta.json'))

test('every transcribed Korean creator move resolves to canonical type, category, power and accuracy', () => {
  const moves = [...catalog.matchAll(/moves: \[([^\]]+)\]/g)].flatMap(([, list]) => [...list.matchAll(/'([^']+)'/g)].map(([, name]) => name))
  assert.ok(moves.length >= 12)
  for (const name of moves) {
    const meta = moveMeta[name]
    assert.ok(meta, `no canonical metadata for ${name}`)
    assert.ok(meta.type && meta.category && 'power' in meta && 'accuracy' in meta, `incomplete metadata: ${name}`)
  }
  assert.match(app, /resolveMoveMeta\(move, \[\], movePoolByKey\)/)
})

test('creator and party render the SAME registered move component and read-only creator cards show metadata', () => {
  assert.match(card, /export function RegisteredMoveSlot/)
  assert.match(card, /registered-move-slot-head/)
  assert.match(card, /getTypeBadgeSrc\(type\)/)
  assert.match(card, /meta\?\.category/)
  assert.match(card, /meta\?\.accuracy/)
  assert.ok((app.match(/<MoveSlotsEditor/g) ?? []).length + (member.match(/<MoveSlotsEditor/g) ?? []).length >= 4)
  assert.doesNotMatch(app, /build\.moves\.map\(move => <span key=\{move\}>\{move\}<\/span>\)/)
})

test('source-recorded stats are displayed only on the matching form, with other form calculated from its base row', () => {
  assert.match(card, /actualStatsForm\s*===\s*formKey/)
  assert.match(app, /megaKey \? megaBaseKey\(megaKey\)/)
  assert.match(helpers, /partyStatValue\(row: Row, member: PartyMember, field: keyof EffortValues\)/)
  assert.match(member, /partyStatValue\(row, member, stat\.key\)/)
  assert.match(app, /createReadonlyCardStats\([^;]*formKey/s)
  assert.match(app, /setCreatorMegaSelection/)
})

test('pre-mega abilities use source choices or matching recorded ability, never the mega-only ability', () => {
  assert.match(catalog, /preMegaAbilities: \['자기과신', '괴력집게'\]/)
  assert.match(app, /preMegaAbilities/)
  assert.match(app, /sourceBackedCardAbility\(\{ megaKey, formKey, rowAbilities: row\?\.abilities_ko/)
  assert.equal(sourceBackedCardAbility({ megaKey: 'mega-scizor', formKey: 'mega-scizor', rowAbilities: ['테크니션'], ability: undefined }), undefined)
  assert.equal(sourceBackedCardAbility({ megaKey: 'mega-scizor', formKey: 'scizor', rowAbilities: ['벌레의알림','테크니션'], ability: '테크니션', preMegaAbilities: ['벌레의알림'] }), '벌레의알림')
  const roster = JSON.parse(read('../../../src/canonical-data/champions/pokemon_champions_verified_data.json')).rows
  for (const [key, ability] of [['mega-floette', '페어리오라'], ['mega-starmie', '천하장사']]) {
    const row = roster.find(row => row.key === key)
    assert.deepEqual(row.abilities_ko, [ability])
  }
})
