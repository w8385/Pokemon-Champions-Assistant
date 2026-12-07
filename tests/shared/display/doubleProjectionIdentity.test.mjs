import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { Window } from 'happy-dom'

const text = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const source = ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const names = ['doubleOpponentIndexBySlot', 'doubleActionMoveBySlot', 'setDoubleActionMoveBySlot', 'doubleActionTargetBySlot', 'setDoubleActionTargetBySlot']
const declarations = new Map()
const owners = new Map()
function visit(node) {
  if (ts.isVariableDeclaration(node)) {
    const name = node.name.getText(source)
    if (names.includes(name)) declarations.set(name, node)
    if (['doubleSpeedOrder', 'doubleBoardStateCards', 'doubleActionOptionsBySlot', 'doubleActionOrder', 'doubleActionCards', 'doubleCombinedDamageSummary', 'buildDoubleDamageContext'].includes(name)) owners.set(name, node.initializer)
  }
  ts.forEachChild(node, visit)
}
visit(source)
for (const name of names) assert.ok(declarations.has(name), name)

const slots = ['myLeft', 'myRight', 'oppLeft', 'oppRight']
const declarationText = names.map(name => `const ${declarations.get(name).getText(source)};`).join('\n')
const stateText = [
  ['doubleOppLeft', '0'], ['doubleOppRight', 'undefined'],
  ...slots.map(slot => [`doubleActionMove${slot[0].toUpperCase()}${slot.slice(1)}`, "''"]),
  ...slots.map(slot => [`doubleActionTarget${slot[0].toUpperCase()}${slot.slice(1)}`, slot.startsWith('my') ? "'oppLeft'" : "'myLeft'"]),
].map(([name, initial]) => `const [${name}, set${name[0].toUpperCase()}${name.slice(1)}] = React.useState(${initial});`).join('\n')
const compiled = ts.transpileModule(`function Harness({ onRender }) { ${stateText}\n${declarationText}\nonRender({ maps: { ${names.join(', ')} }, inputs: { setDoubleOppLeft, setDoubleOppRight, ${slots.map(slot => `setDoubleActionMove${slot[0].toUpperCase()}${slot.slice(1)}, setDoubleActionTarget${slot[0].toUpperCase()}${slot.slice(1)}`).join(', ')} } }); return null; }`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const Harness = new Function('React', `${compiled}; return Harness`)(React)

async function mounted(run) {
  const window = new Window({ url: 'http://localhost/' })
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const container = window.document.createElement('div')
  window.document.body.append(container)
  const root = createRoot(container)
  let current
  const render = async () => { await act(async () => { root.render(React.createElement(Harness, { onRender: value => { current = value } })) }); return current }
  const update = async (setter, value) => { await act(async () => { current.inputs[setter](value) }); return current }
  try { await render(); await run({ render, update, get current() { return current } }) }
  finally {
    await act(async () => root.unmount())
    await window.happyDOM.close()
    Object.assign(globalThis, previous)
  }
}

test('actual Double projections retain identities on an unrelated mounted rerender', async () => {
  await mounted(async ({ render, current }) => {
    const before = current.maps
    const after = (await render()).maps
    for (const name of names) assert.strictEqual(after[name], before[name], name)
  })
})

test('actual Double projections update only their original slots and setters route independently', async () => {
  await mounted(async harness => {
    assert.equal(harness.current.maps.doubleOpponentIndexBySlot.oppLeft, 0)
    assert.equal(harness.current.maps.doubleOpponentIndexBySlot.oppRight, undefined)
    assert.equal(harness.current.maps.doubleOpponentIndexBySlot.myLeft, undefined)
    for (const [slot, value] of [['oppLeft', 2], ['oppRight', 0]]) {
      const old = harness.current.maps.doubleOpponentIndexBySlot
      await harness.update(slot === 'oppLeft' ? 'setDoubleOppLeft' : 'setDoubleOppRight', value)
      assert.equal(harness.current.maps.doubleOpponentIndexBySlot[slot], value)
      assert.notStrictEqual(harness.current.maps.doubleOpponentIndexBySlot, old)
    }
    for (const [kind, values] of [['Move', ['A', '', 'C', 'D']], ['Target', ['oppRight', 'oppLeft', 'myRight', 'myLeft']]]) {
      const key = `doubleAction${kind}BySlot`
      const setterKey = `setDoubleAction${kind}BySlot`
      for (const [index, slot] of slots.entries()) {
        const old = harness.current.maps[key]
        const other = slots.filter(s => s !== slot).map(s => old[s])
        await act(async () => { harness.current.maps[setterKey][slot](values[index]) })
        assert.equal(harness.current.maps[key][slot], values[index], `${kind} ${slot}`)
        assert.deepEqual(slots.filter(s => s !== slot).map(s => harness.current.maps[key][s]), other)
        if (old[slot] !== values[index]) assert.notStrictEqual(harness.current.maps[key], old)
      }
      assert.deepEqual(slots.map(slot => harness.current.maps[key][slot]), values)
    }
  })
})

test('actual Double consumer dependency chain keeps lazy metadata readiness and target-only summary invalidation', () => {
  const deps = name => {
    const initializer = owners.get(name)
    assert.ok(initializer && ts.isCallExpression(initializer), name)
    return initializer.arguments[1].elements.map(element => element.getText(source))
  }
  for (const name of ['doubleBoardStateCards', 'doubleSpeedOrder', 'doubleActionCards', 'doubleCombinedDamageSummary']) {
    const initializer = owners.get(name)
    assert.ok(ts.isCallExpression(initializer) && ts.isParenthesizedExpression(initializer.expression), name)
    assert.ok(ts.isArrowFunction(initializer.expression.expression), name)
  }
  assert.match(owners.get('doubleBoardStateCards').getText(source), /slotOrder\.map/)
  assert.match(owners.get('doubleSpeedOrder').getText(source), /entries\.slice\(\)\.sort/)
  assert.ok(ts.isArrowFunction(owners.get('buildDoubleDamageContext')))
  assert.match(owners.get('doubleActionOptionsBySlot').getText(source), /Object\.fromEntries\(doubleBoardStateCards\.map\(\(card\) => \[card\.slot, card\.moves\]\)\)/)
  assert.ok(deps('doubleActionOrder').includes('doubleActionOptionsBySlot'))
  assert.match(owners.get('doubleActionCards').getText(source), /buildDoubleDamageContext\(slot, targetSlot, move, spreadMove\)/)
  assert.match(owners.get('doubleCombinedDamageSummary').getText(source), /doubleActionTargetBySlot\[attackerSlot\]/)
  assert.match(owners.get('doubleCombinedDamageSummary').getText(source), /buildDoubleDamageContext\(attackerSlot, defenderSlot, moveName, spreadMove\)/)
  assert.match(owners.get('buildDoubleDamageContext').getText(source), /resolveMoveMeta\(moveName, moveOptions, movePoolByKey\)/)
  assert.match(owners.get('buildDoubleDamageContext').getText(source), /heldAbilityError\(/)
  assert.match(owners.get('buildDoubleDamageContext').getText(source), /resolveMoveType\(moveName, moveOptions, movePoolByKey\)/)
  assert.match(owners.get('doubleActionCards').getText(source), /doubleActionMoveBySlot\[slot\]/)
  assert.match(owners.get('doubleActionCards').getText(source), /doubleActionTargetBySlot\[slot\]/)
  const orderBody = owners.get('doubleActionOrder').arguments[0].getText(source)
  assert.match(orderBody, /resolveMoveMeta\(selectedMove, moveOptions, movePoolByKey\)/)
  assert.match(orderBody, /lookupMoveMeta\(name\)/)
  assert.match(owners.get('doubleCombinedDamageSummary').expression.expression.body.getText(source), /selectedTarget === defenderSlot/)
  const loader = text.slice(text.indexOf('const [dexCatalogInputs, setDexCatalogInputs]'), text.indexOf('const dexMoveOptions ='))
  assert.match(loader, /Promise\.all\(\[\s*loadMoveMetaByName\(\)\.then\(refreshCatalogInputs\),\s*loadUsageTopMovesByKey\(\),\s*loadDexDescriptions\(\)\.then\(refreshCatalogInputs\),\s*\]\)\.then\(refreshCatalogInputs\)/)
  assert.match(loader, /React\.useState\(getDexCatalogSearchInputs\)/)
  assert.match(loader, /if \(!cancelled\) setDexCatalogInputs\(getDexCatalogSearchInputs\(\)\)/)
  assert.match(text, /filterDexMoveOptions\(deferredDexSearch, \{ allowLoose: false \}, dexCatalogInputs\)/)
  const catalog = readFileSync(new URL('../../../src/adapters/catalog/data.ts', import.meta.url), 'utf8')
  assert.match(catalog, /Object\.assign\(MOVE_META_BY_NAME, mod\.default/)
  assert.match(catalog, /connectLegacyMoveMetadata\(name => MOVE_META_BY_NAME\[name\]/)
})
