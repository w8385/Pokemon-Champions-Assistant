import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const appText = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const frozenPhases = JSON.parse(readFileSync(new URL('../../fixtures/doubleLegacyPhases.json', import.meta.url), 'utf8'))
const app = ts.createSourceFile('App.tsx', appText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const declarations = new Map()
const effects = []
let persistedPayload
function visit(node) {
  if (ts.isVariableDeclaration(node)) {
    if (ts.isIdentifier(node.name)) declarations.set(node.name.text, node)
    if (ts.isArrayBindingPattern(node.name)) {
      const name = node.name.elements[0]?.name
      if (name && ts.isIdentifier(name)) declarations.set(name.text, node)
    }
    if (ts.isIdentifier(node.name) && node.name.text === 'payload' && ts.isObjectLiteralExpression(node.initializer) &&
      node.parent?.parent?.parent?.getText(app).includes('persistenceController.persist(payload)')) persistedPayload = node.initializer
  }
  if (ts.isCallExpression(node) && node.expression.getText(app) === 'React.useEffect') effects.push(node)
  ts.forEachChild(node, visit)
}
visit(app)
const slots = ['myLeft', 'myRight', 'oppLeft', 'oppRight']
const legacyNames = ['doubleAttackerSlot', 'doubleDefenderSlot', 'doubleSpreadMove', 'doubleMoveName']
const stateNames = [...legacyNames,
  ...slots.map(slot => `doubleActionMove${slot[0].toUpperCase()}${slot.slice(1)}`),
  ...slots.map(slot => `doubleActionTarget${slot[0].toUpperCase()}${slot.slice(1)}`), 'doubleActionFocusSlot']
const projectionNames = ['doubleActionMoveBySlot', 'setDoubleActionMoveBySlot',
  'doubleActionTargetBySlot', 'setDoubleActionTargetBySlot',
  'doubleActionOptionsBySlot', 'doubleTargetOptionsBySlot', 'doubleFocusedActionTarget', 'doubleFocusedActionMove']
const textOf = name => {
  const declaration = declarations.get(name)
  assert.ok(declaration, `App declaration missing: ${name}`)
  return `const ${declaration.getText(app)};`
}
const effectOwners = [
  ['setDoubleActionMoveBySlot', 'doubleActionOptionsBySlot'],
  ['setDoubleActionTargetBySlot', 'doubleTargetOptionsBySlot'],
]
function callsSetter(node, name) {
  let found = false
  function walk(child) {
    if (ts.isCallExpression(child) && (child.expression.getText(app) === name ||
      (ts.isElementAccessExpression(child.expression) && child.expression.expression.getText(app) === name))) found = true
    ts.forEachChild(child, walk)
  }
  walk(node.arguments[0])
  return found
}
const selectedEffects = effectOwners.map(([name, dependency]) => {
  const matches = effects.filter(node => callsSetter(node, name) && ts.isArrayLiteralExpression(node.arguments[1]) &&
    node.arguments[1].elements.some(element => element.getText(app) === dependency))
  assert.equal(matches.length, 1, `unique App effect writing ${name} depending on ${dependency}`)
  return matches[0]
}).sort((left, right) => left.pos - right.pos)
assert.deepEqual(selectedEffects.map(effect => effectOwners.find(([name, dependency]) => callsSetter(effect, name) &&
  effect.arguments[1].elements.some(element => element.getText(app) === dependency))[0]), effectOwners.map(([name]) => name))
assert.ok(persistedPayload, 'real persistence payload object')
const persistedKeys = [...stateNames]
const properties = persistedPayload.properties.filter(property => persistedKeys.includes(property.name?.getText(app)))
assert.equal(properties.length, 13, 'all thirteen Double selection/spread payload properties')
assert.deepEqual(properties.map(property => property.name.getText(app)).sort(), [...persistedKeys].sort())
const payloadText = properties.map(property => property.getText(app)).join(', ')
const fragment = `function Harness({ persisted, doubleSlotMeta, doubleBoardStateCards, confirmedMovesByKey, doubleSlotIsTargetable, onCommit }) {
${stateNames.filter(name => !legacyNames.includes(name)).map(textOf).join('\n')}
${projectionNames.map(textOf).join('\n')}
${selectedEffects.map(effect => effect.getText(app)).join('\n')}
const { doubleAttackerSlot, doubleDefenderSlot, doubleSpreadMove, doubleMoveName } = useDoubleLegacySelection({ persisted, doubleSlotMeta, confirmedMovesByKey, doubleActionFocusSlot, doubleFocusedActionTarget, doubleFocusedActionMove });
const payload = { ${payloadText} };
React.useLayoutEffect(() => { onCommit(JSON.parse(JSON.stringify(payload))) });
return React.createElement('output', null, JSON.stringify(payload));
}`
const result = ts.transpileModule(fragment, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }, reportDiagnostics: true })
assert.deepEqual(result.diagnostics?.filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error), [])

const originalGlobals = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']
async function mounted(seed, options, domain) {
  const window = new Window({ url: 'http://localhost/' })
  const prior = new Map(originalGlobals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  let root
  try {
    Object.defineProperties(globalThis, {
      window: { configurable: true, writable: true, value: window },
      document: { configurable: true, writable: true, value: window.document },
      HTMLElement: { configurable: true, writable: true, value: window.HTMLElement },
      IS_REACT_ACT_ENVIRONMENT: { configurable: true, writable: true, value: true },
    })
    const { createRoot } = await import('react-dom/client')
    const Harness = new Function('React', 'useDoubleLegacySelection', `${result.outputText}; return Harness`)(React, domain.useDoubleLegacySelection)
    const host = window.document.createElement('div')
    window.document.body.append(host)
    root = createRoot(host)
    const commits = []
    await act(async () => root.render(React.createElement(Harness, {
      persisted: seed, doubleSlotMeta: options.meta, doubleBoardStateCards: options.cards,
      confirmedMovesByKey: options.confirmedMovesByKey, doubleSlotIsTargetable: options.doubleSlotIsTargetable ?? (() => true), onCommit: payload => commits.push(payload),
    })))
    return { final: JSON.parse(host.textContent), commits }
  } finally {
    try { if (root) await act(async () => root.unmount()) }
    finally {
      try { await window.happyDOM.close() }
      finally {
        for (const [key, descriptor] of prior) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor)
          else Reflect.deleteProperty(globalThis, key)
        }
      }
    }
  }
}
const targetBySlot = { myLeft: 'oppLeft', myRight: 'oppRight', oppLeft: 'myLeft', oppRight: 'myRight' }
function fixture(oppMoves = []) {
  const meta = Object.fromEntries(slots.map(slot => [slot, {
    label: slot, side: slot.startsWith('my') ? 'my' : 'opp',
    option: slot === 'oppLeft' && oppMoves.length ? { entry: { key: 'opponent', revealedMoves: oppMoves }, row: null } : null,
  }]))
  const cards = slots.map(slot => ({ slot, moves: slot === 'oppLeft' ? oppMoves : [] }))
  return { meta, cards, confirmedMovesByKey: {}, doubleSlotIsTargetable: () => true }
}
function seed(overrides = {}) {
  return {
    doubleAttackerSlot: 'oppLeft', doubleDefenderSlot: 'myLeft', doubleSpreadMove: true,
    doubleMoveName: 'legacy-nonspread', doubleActionFocusSlot: 'myLeft',
    ...Object.fromEntries(slots.map(slot => [`doubleActionMove${slot[0].toUpperCase()}${slot.slice(1)}`, ''])),
    ...Object.fromEntries(slots.map(slot => [`doubleActionTarget${slot[0].toUpperCase()}${slot.slice(1)}`, targetBySlot[slot]])),
    ...overrides,
  }
}
let domainPromise
function domain() {
  domainPromise ??= (async () => {
    const server = await createSsrServer()
    try {
      const [tags, key, owner] = await Promise.all([
        server.ssrLoadModule('/src/domain/battle/moveTags.ts'),
        server.ssrLoadModule('/src/domain/battle/moveKey.ts'),
        server.ssrLoadModule('/src/features/double/useDoubleLegacySelection.ts'),
      ])
      return { DOUBLE_SPREAD_MOVE_NAMES: tags.DOUBLE_SPREAD_MOVE_NAMES, normalizeSearchText: key.normalizeSearchText, useDoubleLegacySelection: owner.useDoubleLegacySelection }
    } finally { await server.close() }
  })()
  return domainPromise
}
function assertPayload(actual, expected) {
  assert.deepEqual(Object.keys(actual.final).sort(), [...stateNames].sort())
  assert.deepEqual(actual.final, actual.commits.at(-1), 'serialized actual App payload projection is settled')
  assert.equal(actual.final.doubleSpreadMove, expected.doubleSpreadMove, 'doubleSpreadMove')
  assert.deepEqual(actual.final, expected, 'all thirteen serialized Double selection/spread properties')
}

function assertFrozenPhases(actual, phases, caseName) {
  assert.deepEqual(actual.commits.map(commit => [commit.doubleAttackerSlot, commit.doubleDefenderSlot,
    commit.doubleMoveName, commit.doubleSpreadMove, commit.doubleActionMoveOppLeft]), phases,
  'exact ordered committed phases recorded from pre-migration App, including transient spread')
  assert.deepEqual(actual.commits, frozenPhases[caseName], 'all thirteen fields of every committed phase match pre-migration App')
}

test('Double empty focused moves clear legacy name and stale spread through live recovery', async () => {
  const tags = await domain()
  assert.equal(tags.DOUBLE_SPREAD_MOVE_NAMES.has(tags.normalizeSearchText('legacy-nonspread')), false)
  const empty = await mounted(seed({ doubleAttackerSlot: 'myLeft' }), fixture(), tags)
  assertFrozenPhases(empty, [['myLeft', 'myLeft', 'legacy-nonspread', true, ''], ['myLeft', 'oppLeft', '', false, '']], 'empty')
  assertPayload(empty, { ...seed({ doubleAttackerSlot: 'myLeft' }), doubleDefenderSlot: 'oppLeft', doubleMoveName: '', doubleSpreadMove: false })
  const sameSeedAsWarm = await mounted(seed(), fixture(), tags)
  assertFrozenPhases(sameSeedAsWarm, [['oppLeft', 'myLeft', 'legacy-nonspread', true, ''], ['myLeft', 'oppLeft', '', false, '']], 'emptyWarmSeed')
  assertPayload(sameSeedAsWarm, { ...seed(), doubleAttackerSlot: 'myLeft', doubleDefenderSlot: 'oppLeft', doubleMoveName: '', doubleSpreadMove: false })
  const commanderFixture = { ...fixture(), doubleSlotIsTargetable: slot => slot !== 'oppRight' }
  const repairedTarget = await mounted(seed({ doubleActionTargetMyLeft: 'oppRight', doubleActionTargetMyRight: 'oppRight' }), commanderFixture, tags)
  assert.equal(repairedTarget.final.doubleActionTargetMyLeft, 'oppLeft')
  assert.equal(repairedTarget.final.doubleActionTargetMyRight, 'oppLeft')
})

test('Double warm legacy attacker briefly resolves spread then focused empty slot retains spread', async () => {
  const tags = await domain()
  assert.equal(tags.DOUBLE_SPREAD_MOVE_NAMES.has(tags.normalizeSearchText('방전')), true)
  const warm = await mounted(seed(), fixture(['방전']), tags)
  assertFrozenPhases(warm, [['oppLeft', 'myLeft', 'legacy-nonspread', true, ''],
    ['myLeft', 'oppLeft', '방전', false, '방전'], ['myLeft', 'oppLeft', '', true, '방전']], 'warm')
  assert.ok(warm.commits.some(commit => commit.doubleMoveName === '방전'), 'actual intermediate spread move was committed')
  assertPayload(warm, { ...seed(), doubleAttackerSlot: 'myLeft', doubleDefenderSlot: 'oppLeft', doubleMoveName: '', doubleSpreadMove: true,
    doubleActionMoveOppLeft: '방전' })
})
