import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { discoverTests, validateTestPlacement } from '../../../scripts/quality/test-inventory.mjs'

const root = resolve(import.meta.dirname, '../../..')

test('actual repository tests live under recognized responsibility owners', () => {
  assert.doesNotThrow(() => validateTestPlacement(discoverTests(root)))
})

test('placement rejects a root test with an actionable owner path', () => {
  assert.throws(() => validateTestPlacement(['tests/new.test.mjs']), /tests\/\{domain,features,shared,app,quality\}\/.*owner/)
})

test('placement rejects unknown responsibility folders', () => {
  assert.throws(() => validateTestPlacement(['tests/misc/new.test.mjs']), /tests\/\{domain,features,shared,app,quality\}\/.*owner/)
})
