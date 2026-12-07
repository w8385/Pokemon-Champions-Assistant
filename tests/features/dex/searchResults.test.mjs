import test from 'node:test'
import assert from 'node:assert/strict'
import { createSsrServer } from '../../support/ssrServer.mjs'

async function owner(run) {
  const server = await createSsrServer({ appType: 'custom' })
  try {
    const search = await server.ssrLoadModule('/src/features/dex/searchResults.ts')
    const data = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
    await run(search, data)
  } finally { await server.close() }
}

test('Dex owner resolves direct four-kind selections independently of query and rejects unknown or wrong-kind', async () => owner(async ({ resolveDexSelectedResult }) => {
  for (const [kind, key] of [['pokemon', 'pikachu'], ['move', '볼가득넣기'], ['ability', 'trace'], ['item', 'あついいわ']]) {
    const result = resolveDexSelectedResult(`${kind}:${key}`, kind)
    assert.equal(result?.kind, kind)
    assert.equal(result?.key, key)
    assert.equal(resolveDexSelectedResult(`${kind}:${key}`, kind === 'move' ? 'item' : 'move'), null)
  }
  assert.equal(resolveDexSelectedResult('move:실제로없는기술', 'move'), null)
  assert.equal(resolveDexSelectedResult('item:not-a-dex-item', 'item'), null)
}))

test('Dex owner reads mutable lazy metadata and Japanese ability aliases on the same query', async () => owner(async (search, data) => {
  assert.deepEqual(search.buildDexAllResults('', 'ko'), [])
  const before = search.filterDexAbilityOptions('トレース', { allowLoose: false })
  assert.ok(!before.some(entry => entry.key === 'trace'))
  await Promise.all([data.loadDexDescriptions(), data.loadMoveMetaByName()])
  assert.ok(search.filterDexAbilityOptions('トレース', { allowLoose: false }).some(entry => entry.key === 'trace'))
  assert.ok(search.filterDexItemOptions('Alakazite', 'en').includes('후딘나이트'))
  assert.equal(search.filterDexMoveOptions('성장', { allowLoose: false }).find(entry => entry.key === '성장')?.meta.type, 'grass')
  assert.ok(search.buildDexAllResults('trace', 'en').some(entry => entry.kind === 'ability'))
}))

test('Dex explicit catalog inputs retain pending results after the producers complete, while ready inputs expose all four kinds', async () => owner(async (search, data) => {
  const pending = data.getDexCatalogSearchInputs()
  assert.ok(!search.filterDexAbilityOptions('トレース', { allowLoose: false }, pending).some(entry => entry.key === 'trace'))
  await Promise.all([data.loadMoveMetaByName(), data.loadUsageTopMovesByKey(), data.loadDexDescriptions()])
  const ready = data.getDexCatalogSearchInputs()
  assert.ok(search.filterDexMoveOptions('성장', { allowLoose: false }, ready).some(entry => entry.meta.type === 'grass'))
  assert.ok(search.filterDexAbilityOptions('トレース', { allowLoose: false }, ready).some(entry => entry.key === 'trace'))
  assert.ok(search.filterDexItemOptions('Alakazite', 'en', ready).includes('후딘나이트'))
  assert.ok(search.buildDexAllResults('Alakazite', 'en', ready).some(entry => entry.kind === 'item' && entry.key === '후딘나이트'))
  assert.ok(!search.filterDexAbilityOptions('トレース', { allowLoose: false }, pending).some(entry => entry.key === 'trace'))
  assert.ok(!search.filterDexItemOptions('Alakazite', 'en', pending).includes('후딘나이트'))
  const browse = view => search.buildDexBrowseResults(false, [], 'item', [], [], [], ['후딘나이트'], 'en', view)[0].previewText
  assert.equal(browse(pending), '')
  assert.ok(browse(ready).length > 0)
  const pendingMoves = search.filterDexMoveOptions('', { allowLoose: false }, pending)
  const historical = search.filterDexMoveOptions('', { allowLoose: false }, ready).find(entry => !pendingMoves.some(old => old.key === entry.key))
  assert.ok(historical, 'the historical-only move catalog joins the pinned game index after loading')
  assert.deepEqual(search.filterDexMoveOptions(historical.name, { allowLoose: false }, pending), [])
  assert.ok(search.filterDexMoveOptions(historical.name, { allowLoose: false }, ready).some(entry => entry.key === historical.key))
}))
