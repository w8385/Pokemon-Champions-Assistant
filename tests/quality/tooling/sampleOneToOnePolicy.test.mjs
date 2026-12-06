import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sampleSelectionReplacesTarget } from '../../../scripts/quality/sample-one-to-one-policy.mjs'

const selection = (target, argument) => `function App() { const [targets, set${target}Targets] = React.useState([]); const add${target}Target = (key: string) => { set${target}Targets(${argument}); } }`
const object = target => `{ ...blank${target}Target(), sampleConditions: condition, key }`

test('sample selection accepts reordered object properties in a singleton replacement', () => {
  assert.equal(sampleSelectionReplacesTarget(selection('SampleDamage', `[${object('SampleDamage')}]`), 'SampleDamage'), true)
})

test('sample selection verifies actual App speed and damage handlers', () => {
  const source = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
  for (const target of ['SampleSpeed', 'SampleDamage']) assert.equal(sampleSelectionReplacesTarget(source, target), true)
})

test('sample selection rejects append and updater callbacks', () => {
  assert.equal(sampleSelectionReplacesTarget(selection('SampleDamage', `prev => [...prev, ${object('SampleDamage')}]`), 'SampleDamage'), false)
})

test('sample selection rejects two opponents', () => {
  assert.equal(sampleSelectionReplacesTarget(selection('SampleSpeed', `[${object('SampleSpeed')}, ${object('SampleSpeed')}]`), 'SampleSpeed'), false)
})

test('sample selection rejects wrong setter or missing key and blank initializer', () => {
  assert.equal(sampleSelectionReplacesTarget(`const addSampleDamageTarget = (key: string) => { setSampleSpeedTargets([${object('SampleDamage')}]) }`, 'SampleDamage'), false)
  assert.equal(sampleSelectionReplacesTarget(selection('SampleDamage', '[{ ...blankSampleDamageTarget(), item: key }]'), 'SampleDamage'), false)
  assert.equal(sampleSelectionReplacesTarget(selection('SampleDamage', '[{ key }]'), 'SampleDamage'), false)
})

test('sample selection rejects conditional and nested setter calls', () => {
  const valid = selection('SampleDamage', '[{ ...blankSampleDamageTarget(), key }]')
  assert.equal(sampleSelectionReplacesTarget(valid.replace('setSampleDamageTargets([{', 'if (false) setSampleDamageTargets([{'), 'SampleDamage'), false)
  assert.equal(sampleSelectionReplacesTarget(valid.replace('setSampleDamageTargets([{', 'const later = () => setSampleDamageTargets([{'), 'SampleDamage'), false)
  assert.equal(sampleSelectionReplacesTarget(valid.replace('setSampleDamageTargets([{', 'return; setSampleDamageTargets([{'), 'SampleDamage'), false)
})

test('sample selection rejects overwritten keys and later spreads', () => {
  for (const suffix of [', key: "wrong"', ', ...override']) {
    assert.equal(sampleSelectionReplacesTarget(selection('SampleDamage', `[{ ...blankSampleDamageTarget(), key${suffix} }]`), 'SampleDamage'), false)
  }
})

test('sample selection rejects shadowed or unrelated setter bindings', () => {
  const valid = selection('SampleDamage', '[{ ...blankSampleDamageTarget(), key }]')
  assert.equal(sampleSelectionReplacesTarget(valid.replace('setSampleDamageTargets([{', 'const setSampleDamageTargets = () => {}; setSampleDamageTargets([{'), 'SampleDamage'), false)
  assert.equal(sampleSelectionReplacesTarget(valid.replace('const [targets, setSampleDamageTargets] = React.useState([]);', 'const setSampleDamageTargets = () => {};'), 'SampleDamage'), false)
})

test('sample selection rejects malformed source, rebound key, and duplicate handlers', () => {
  const valid = selection('SampleSpeed', '[{ ...blankSampleSpeedTarget(), key }]')
  assert.equal(sampleSelectionReplacesTarget(`${valid} const x = (`, 'SampleSpeed'), false)
  assert.equal(sampleSelectionReplacesTarget(valid.replace('setSampleSpeedTargets([{', 'key = "wrong"; setSampleSpeedTargets([{'), 'SampleSpeed'), false)
  assert.equal(sampleSelectionReplacesTarget(`${valid}\n${valid}`, 'SampleSpeed'), false)
})
