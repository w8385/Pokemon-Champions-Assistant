import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const owner_10 = readFileSync(new URL('../../../src/shared/display/abilityPresentation.ts', import.meta.url), 'utf8')
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSsrServer } from '../../support/ssrServer.mjs'

const app = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const member = readFileSync(new URL('../../../src/features/party/PartyMemberCard.tsx', import.meta.url), 'utf8')
const editor = readFileSync(new URL('../../../src/features/party/usePartyEditor.ts', import.meta.url), 'utf8')
const roster = JSON.parse(readFileSync(new URL('../../../src/canonical-data/champions/pokemon_champions_verified_data.json', import.meta.url)))
const labels = JSON.parse(readFileSync(new URL('../../../src/canonical-data/champions/verifiedAbilityLabels.json', import.meta.url))).abilities

test('party and builder explicitly reselecting the same key retain every manually edited build field', () => {
  const callback = app.slice(app.indexOf('const selectSpecies = ('), app.indexOf('const effectiveCalcMode ='))
  assert.match(app, /selectPartySpecies\(idx, key\)/)
  assert.match(member, /onSelect=\{key => selectPartySpecies\(idx, key\)\}/)
  assert.match(editor, /const selectPartySpecies = /)
  assert.match(editor, /if \(key === member\.key\) \{\s*setPartySearch\([\s\S]*?return\s*\}/)
  assert.match(callback, /if \(key === sampleForge\.key\) \{\s*setSampleSearch\([\s\S]*?return\s*\}/)
  assert.match(editor, /ability: abilityForSpeciesSelection\(indexByKey\.get\(key\), '', key, ''\)/)
  assert.match(callback, /setSampleForge\(\(prev\) => \(\{ \.\.\.prev, key, ability: defaultAbilityForKey\(key\)/)
})

test('known historic KO ability labels render in EN/JA without rewriting their saved value', async () => {
  const server = await createSsrServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const { PokemonBuildFields } = await server.ssrLoadModule('/src/shared/display/PokemonBuildFields.tsx')
    for (const [key, storedKo] of [['mega-eelektross', '천정부지'], ['mega-pyroar', '불꽃의갈기']]) {
      const slug = roster.rows.find(row => row.key === key).abilities[0]
      for (const language of ['en', 'ja']) {
        const visible = labels[slug][language]
        const html = renderToStaticMarkup(React.createElement(PokemonBuildFields, {
          identity: key, ability: storedKo, abilityLabel: visible, nature: '', item: '',
          abilities: [{ value: visible, label: visible }], natures: [], itemOptions: () => [],
          onAbility: () => {}, onNature: () => {}, onItem: () => {},
          labels: { ability: 'Ability', nature: 'Nature', item: 'Item', none: 'None', itemPlaceholder: 'Item' },
          itemLabel: value => value, itemSprite: () => '/sprite.svg',
        }))
        assert.match(html, new RegExp(`<strong>${visible}</strong>`))
        assert.match(html, new RegExp(`aria-label="Ability: ${visible}"`))
      }
    }
    const unknown = renderToStaticMarkup(React.createElement(PokemonBuildFields, {
      identity: 'unknown', ability: 'creator-original', abilityLabel: undefined, nature: '', item: '', abilities: [], natures: [], itemOptions: () => [],
      onAbility: () => {}, onNature: () => {}, onItem: () => {},
      labels: { ability: 'Ability', nature: 'Nature', item: 'Item', none: 'None', itemPlaceholder: 'Item' }, itemLabel: value => value, itemSprite: () => '/sprite.svg',
    }))
    assert.match(unknown, /<strong>creator-original<\/strong>/)
  } finally { await server.close() }
})

test('party and builder use the same verified ability resolver for chips, retaining original storage', () => {
  assert.match(owner_10, /function selectedAbilityDisplayName\(row: Row, storedAbility: string, language: SiteLanguage\)/)
  assert.match(owner_10, /resolveSelectedAbility\(row, storedAbility, language\)/)
  assert.match(member, /abilityLabel=\{selectedAbilityDisplayName\(row, member\.ability, siteLanguage\)\}/)
  assert.match(app, /abilityLabel=\{selectedAbilityDisplayName\(sampleRow, sampleForge\.ability, siteLanguage\)\}/)
  assert.match(member, /ability=\{member\.ability\}/)
  assert.match(app, /ability=\{sampleForge\.ability\}/)
})

test('actual row resolver maps only known persisted ability values in each locale', async () => {
  const server = await createSsrServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const { selectedAbilityDisplayName } = await (async () => Object.assign({}, ...await Promise.all(["/src/App.tsx", "/src/shared/display/abilityPresentation.ts"].map(path => server.ssrLoadModule(path)))))()
    for (const [key, stored] of [['mega-eelektross', '천정부지'], ['mega-pyroar', '불꽃의갈기']]) {
      const row = roster.rows.find(entry => entry.key === key)
      for (const language of ['ko', 'en', 'ja']) {
        assert.equal(selectedAbilityDisplayName(row, stored, language), labels[row.abilities[0]][language])
        assert.equal(selectedAbilityDisplayName(row, row.abilities[0], language), labels[row.abilities[0]][language])
      }
      assert.equal(selectedAbilityDisplayName(row, '', 'ja'), undefined)
      assert.equal(selectedAbilityDisplayName(row, 'creator-original', 'ja'), undefined)
      assert.equal(selectedAbilityDisplayName(roster.rows.find(entry => entry.key === (key === 'mega-pyroar' ? 'mega-eelektross' : 'mega-pyroar')), stored, 'en'), undefined)
    }
  } finally { await server.close() }
})
