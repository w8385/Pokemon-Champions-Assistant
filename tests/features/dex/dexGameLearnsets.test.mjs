import test from 'node:test'
import assert from 'node:assert/strict'
import { createSsrServer } from '../../support/ssrServer.mjs'
import { readFileSync } from 'node:fs'

const data = JSON.parse(readFileSync(new URL('../../../src/canonical-data/champions/dexGameLearnsets.json', import.meta.url), 'utf8'))
const mapping = JSON.parse(readFileSync(new URL('../../../scripts/dex_game_primary_key_map.json', import.meta.url), 'utf8'))
const ids = key => data.forms[key].moves

test('pinned source and exhaustive mapped roster preserve exact form identity', () => {
  assert.equal(data.source.commit, 'c58cd0e1c932dc9c8e89ddc14451a0a15051cec8')
  assert.equal(data.source.date, '2026-12-03')
  assert.equal(Object.keys(data.forms).length, 371)
  assert.deepEqual(Object.keys(data.forms).sort(),Object.keys(mapping).sort())
  assert.ok(Object.entries(mapping).every(([key, evidence]) => data.forms[key].primaryId === evidence.primaryId))
  assert.equal(data.source.sha256['masterdata/waza_learn.json'],'421110459f2f921a8e4d515f978d0aa1501d2bf48220a8945c1fdd057e16ddc8')
  assert.equal(data.source.sha256['masterdata/waza.json'],'60de666c5bfe80d2a8f72171d81594d3e039183b05b586c5062493ba6bef8ce6')
  assert.deepEqual(Object.keys(data.unresolved).sort(), ['mega-meowstic','tauros-paldean'])
  assert.equal(new Set(Object.values(data.forms).flatMap(form => form.moves)).size, 520)
  assert.equal(data.forms.rotom.primaryId, '0479000')
  assert.equal(data.forms['rotom-heat'].primaryId, '0479001')
  assert.equal(data.forms['rotom-wash'].primaryId, '0479002')
  assert.equal(data.forms['mega-lucario-z'].primaryId, '0448002')
  assert.equal(data.forms['greninja-battle-bond'].primaryId, '0658001')
  assert.equal(data.forms['mega-heatran'].primaryId, '0485001')
  assert.equal(data.forms['mega-tatsugiri-curly'].primaryId, '0978003')
  assert.equal(data.forms['mega-tatsugiri-droopy'].primaryId, '0978004')
  assert.equal(data.forms['mega-tatsugiri-stretchy'].primaryId, '0978005')
  assert.equal(ids('rotom').length,43)
  assert.equal(ids('rotom-heat').length,44)
  assert.equal(ids('rotom-wash').length,44)
  assert.equal(ids('mega-lucario-z').length,83)
  assert.equal(ids('samurott-hisui').length,68)
  assert.ok(ids('rotom-heat').includes(315))
  assert.ok(!ids('rotom').includes(315))
  assert.ok(ids('rotom-wash').includes(56))
  assert.ok(!ids('rotom-heat').includes(56))
  assert.ok(!ids('rotom').includes(5))
  assert.ok(!ids('rotom').includes(17))
  assert.ok(Object.values(data.forms).every(form => form.moves.every(id => data.moves[id])))
})

test('loader projects all moves including status and four source spelling discrepancies without guessed aliases', async () => {
  const server = await createSsrServer({ server:{ middlewareMode:true }, appType:'custom', logLevel:'silent' })
  try {
    const {loadDexGameLearnset} = await server.ssrLoadModule('/src/domain/champions/dexGameLearnsets.ts')
    const result = await loadDexGameLearnset('rotom-wash')
    assert.equal(result.status,'ready')
    assert.equal(result.provenance.kind,'game-snapshot')
    assert.equal(result.provenance.date,'2026-12-03')
    assert.equal(result.moves.length,44)
    assert.ok(result.moves.some(move => move.name==='하이드로펌프'))
    const out = await loadDexGameLearnset('mega-lucario-z')
    assert.equal(out.moves.length,83)
    assert.ok(out.moves.some(move => data.moves[280].appName === move.name))
    assert.equal(data.moves[280].sourceKo,'깨트리기')
    assert.equal(data.moves[280].appName,'깨트리다')
    assert.equal(data.moves[747].appName,'볼가득넣기')
    assert.equal(data.moves[747].type,'normal')
    assert.ok(out.moves.some(move => move.name==='칼춤'))
  } finally { await server.close() }
})

test('ambiguous or unknown forms never inherit base moves or masquerade as ready empty', async () => {
  const server = await createSsrServer({ server:{ middlewareMode:true }, appType:'custom', logLevel:'silent' })
  try {
    const {loadDexGameLearnset} = await server.ssrLoadModule('/src/domain/champions/dexGameLearnsets.ts')
    for (const key of ['mega-meowstic','tauros-paldean']) {
      const result = await loadDexGameLearnset(key)
      assert.equal(result.status,'missing')
      assert.deepEqual(result.moves,[])
      assert.equal(result.provenance.reason,'ambiguous-form')
    }
    const unknown = await loadDexGameLearnset('rotom-invented')
    assert.equal(unknown.status,'missing')
    assert.deepEqual(unknown.moves,[])
    assert.equal(unknown.provenance.reason,'not-recorded')
  } finally { await server.close() }
})
