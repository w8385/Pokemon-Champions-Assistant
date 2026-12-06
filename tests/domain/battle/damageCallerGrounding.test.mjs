import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { loadAppDamageEngine } from '../../../scripts/quality/checks/check-damage-parity.mjs'
import { isDamageGrounded } from '../../../src/domain/battle/modifierRules.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const source = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8')
const quickSource = fs.readFileSync(path.join(root, 'src/features/damage/calculateQuickDamage.ts'), 'utf8')
const ts = createRequire(import.meta.url)(path.join(root, 'node_modules/typescript'))
const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const quickAst = ts.createSourceFile('calculateQuickDamage.ts', quickSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const calls = []
function visit(node, owner) {
  if (ts.isCallExpression(node) && node.expression.getText(owner) === 'resolveDamageModifiers') calls.push({ call: node, owner })
  ts.forEachChild(node, child => visit(child, owner))
}
visit(ast, ast)
visit(quickAst, quickAst)

test('each real resolver call carries attacker identity; only Double passes Doubles format', () => {
  assert.equal(calls.length, 8)
  let doubleCalls = 0
  for (const { call, owner } of calls) {
    const arg = call.arguments[0]
    const directKeys = ts.isObjectLiteralExpression(arg) ? arg.properties.map(p => p.name?.getText(owner)) : []
    const derivesFromQuickInput = arg.getText(owner) === 'modifierInput'
      || (ts.isObjectLiteralExpression(arg) && arg.properties.some(p => ts.isSpreadAssignment(p) && p.expression.getText(owner) === 'modifierInput'))
    assert.ok(directKeys.includes('attackerTypes') || derivesFromQuickInput, `missing actual attacker types at ${owner.fileName}:${owner.getLineAndCharacterOfPosition(call.pos).line + 1}`)
    if (arg.getText(owner).includes("format: 'Doubles'")) doubleCalls += 1
  }
  assert.match(quickSource, /const modifierInput = \{[^\n]*attackerTypes: sourceTypes/)
  assert.equal(doubleCalls, 1, 'one actual Double caller and seven Singles/Quick/sample callers')
})

test('airborne, Levitate and Air Balloon do not receive attacker terrain power', () => {
  const { resolveDamageModifiers: resolve } = loadAppDamageEngine()
  const baseline = {
    attackerAbility: '', attackerItem: '', defenderAbility: '', defenderKey: 'target', defenderItem: '',
    moveName: '검증용', moveMeta: { power: 80, category: 'physical' }, baseMoveType: 'grass',
    moveType: 'grass', movePower: 80, mode: 'physical', effectiveness: 1, attackStage: 0,
    defenseStage: 0, defenderTypes: ['normal'], burned: false, attackerLowHp: false,
    targetPoisoned: false, defenderFullHp: true, movedAfterTarget: false, faintedAllies: 0,
    rivalryMode: 'neutral', parentalBond: false, defenderStatused: false,
    electromorphosisCharged: false, weather: 'none', terrain: 'grassy', reflect: false,
    lightScreen: false, auroraVeil: false, friendGuard: false,
  }
  assert.deepEqual(Array.from(resolve({ ...baseline, attackerTypes: ['normal'] }).fixedBpMods), [5325])
  for (const patch of [
    { attackerTypes: ['flying'] }, { attackerTypes: ['normal'], attackerAbility: 'levitate' },
    { attackerTypes: ['normal'], attackerItem: 'ふうせん' }, { attackerTypes: undefined },
  ]) assert.deepEqual(Array.from(resolve({ ...baseline, ...patch }).fixedBpMods), [])
  assert.deepEqual(Array.from(resolve({ ...baseline, attackerTypes: ['flying'], gravity: true }).fixedBpMods), [5325])
})

test('Gravity and Iron Ball ground otherwise airborne damage participants', () => {
  assert.equal(isDamageGrounded(['flying'], '', '', false), false)
  assert.equal(isDamageGrounded(['flying'], '', '', true), true)
  assert.equal(isDamageGrounded(['normal'], 'levitate', '', true), true)
  assert.equal(isDamageGrounded(['flying'], '', 'くろいてっきゅう'), true)
  assert.equal(isDamageGrounded(['normal'], '', 'ふうせん'), false)
})
