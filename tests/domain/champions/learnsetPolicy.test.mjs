import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dataSourcePolicy } from '../../../src/domain/champions/dataSources.ts'

const app = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
test('runtime move eligibility declares the pinned exact-form snapshot, not historical PokeAPI pools', () => {
  assert.equal(dataSourcePolicy.movePools.sourceOfTruth, 'src/canonical-data/champions/dexGameLearnsets.json')
  assert.match(dataSourcePolicy.movePools.caveat, /2026-12-03/)
  assert.match(dataSourcePolicy.movePools.caveat, /미확정/)
  assert.doesNotMatch(app, /embeddedMovePoolForKey|loadEmbeddedMovePools|resolveFormAwareMovePool/)
})
