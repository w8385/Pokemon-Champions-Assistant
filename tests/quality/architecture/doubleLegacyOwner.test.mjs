import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import ts from 'typescript'
import { ESLint } from 'eslint'
import eslintConfig from '../../../eslint.config.mjs'

const appText = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const ownerUrl = new URL('../../../src/features/double/useDoubleLegacySelection.ts', import.meta.url)
const ownerText = readFileSync(ownerUrl, 'utf8')
const slots = ['doubleAttackerSlot', 'doubleDefenderSlot', 'doubleSpreadMove', 'doubleMoveName']
const expectedEffects = [
  '196e1667bb8db2525417d146c6e9da48ab8d6997254ac3a278816bff51c9b5b5',
  '7bcc3a95ffba6dd4c25d7c3e146679c4aaaa80b5ab40d952f5aac2387905f5b4',
  '7c4915d3422574233e9094690f791ba2e44e8c64f12cde4210c37813230e3e89',
]
const expectedInitializers = [
  '1a6c18994642f311bfbfbe2547327df2518ea5de174112dc6f770bd9d7d0563d',
  '4634b3172c4260673f7a7e1767b503d7d5dc0353da67dc846af003fea426d526',
  'e602422eab9320e5aff132083fd49bdc553d9e2d63e03aff6a7e567f37ea1520',
  '3c25fdf92d0ad6dfceea44527dce46320971ba0ce358f6617a1ec1fca62b9f8a',
]
const digest = text => createHash('sha256').update(text).digest('hex')
const printer = ts.createPrinter({ removeComments: true })
function scan(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const state = new Map(slots.map(name => [name, []]))
  const effects = []
  const hooks = []
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name)) {
      const name = node.name.elements[0]?.name
      if (ts.isIdentifier(name) && state.has(name.text)) state.get(name.text).push(node)
    }
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'React.useEffect') effects.push(node)
    if (ts.isCallExpression(node) && node.expression.getText(source) === 'useDoubleLegacySelection') hooks.push(node)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { source, state, effects, hooks }
}
function checkOwner(appSource, ownerSource) {
  const app = scan(appSource, 'App.tsx')
  const owner = scan(ownerSource, 'useDoubleLegacySelection.ts')
  for (const name of slots) {
    assert.equal(app.state.get(name).length, 0, `${name} has no App state owner`)
    assert.equal(owner.state.get(name).length, 1, `${name} has one native owner`)
    assert.match(owner.state.get(name)[0].initializer.getText(owner.source), /^React\.useState(?:<[^>]+>)?\(/)
  }
  assert.equal(app.hooks.length, 1, 'single hook call')
  assert.ok(ts.isVariableDeclaration(app.hooks[0].parent), 'hook return is consumed directly')
  assert.ok(ts.isVariableStatement(app.hooks[0].parent.parent.parent), 'unconditional top-level App declaration')
  assert.ok(ts.isBlock(app.hooks[0].parent.parent.parent.parent), 'not nested under route/guard')
  assert.deepEqual(slots.map((name, index) => {
    const initializer = owner.state.get(name)[0].initializer
    return digest(printer.printNode(ts.EmitHint.Unspecified, initializer, owner.source)) === expectedInitializers[index]
  }), [true, true, true, true], 'four original persisted lazy guards')
  const ownerFunction = owner.source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'useDoubleLegacySelection')
  assert.ok(ownerFunction && ownerFunction.parameters.length === 1)
  assert.deepEqual(ownerFunction.parameters[0].name.elements.map(element => element.name.getText(owner.source)),
    ['persisted', 'doubleSlotMeta', 'confirmedMovesByKey', 'doubleActionFocusSlot', 'doubleFocusedActionTarget', 'doubleFocusedActionMove'],
  'no foreign setter authority')
  const callOffset = app.hooks[0].getStart(app.source)
  const actionEffects = app.effects.filter(effect => /setDoubleAction(?:Move|Target)BySlot/.test(effect.getText(app.source)))
  assert.equal(actionEffects.length, 2)
  assert.ok(actionEffects.every(effect => effect.getStart(app.source) < callOffset), 'action normalization registers first')
  assert.ok(app.effects.find(effect => effect.getText(app.source).includes('persistenceController.persist(payload)')).getStart(app.source) > callOffset,
    'persistence registers after legacy recovery')
  assert.equal(owner.effects.length, 3, 'exception covers precisely three passive effects')
  assert.deepEqual(owner.effects.map(node => createHash('sha256').update(node.arguments.map(argument =>
    printer.printNode(ts.EmitHint.Unspecified, argument, owner.source)).join('\n')).digest('hex')), expectedEffects,
  'frozen callback and dependency list, including empty spread guard and ordering')
  assert.doesNotMatch(ownerSource, /eslint-disable|setDouble(?:AttackerSlot|DefenderSlot|SpreadMove|MoveName)\s*:/)
  assert.match(appSource, /from ['"]\.\/features\/double\/useDoubleLegacySelection['"]/, 'real feature import')
  assert.equal(digest(printer.printFile(owner.source)), '10607dd77e885a7e0be3959242f3ee60f511860f0983ca8ed421686b4f10f71b',
    'frozen legacy file: put new state or synchronization in a rule-checked owner instead')
}

function checkExceptionScope(config) {
  const overrides = config.filter(entry => ['off', 0].includes(entry.rules?.['react-hooks/set-state-in-effect']))
  assert.equal(overrides.length, 1, 'only one legacy exception is allowed')
  assert.deepEqual(overrides[0].files, ['src/features/double/useDoubleLegacySelection.ts'], 'exception must name the exact legacy owner, not a glob')
  assert.match(overrides[0].name, /ordered passive commits/, 'record the compatibility reason in the config name')
}

test('legacy Double owner is native, singular and preserves frozen passive effect contract', () => {
  checkOwner(appText, ownerText)
})

test('legacy owner contract catches added effects and a changed empty-spread condition', () => {
  assert.throws(() => checkOwner(appText, ownerText.replace(/return \{ doubleAttackerSlot/, "React.useEffect(() => { setDoubleSpreadMove(false) }, [])\n  return { doubleAttackerSlot")), /precisely three/)
  assert.throws(() => checkOwner(appText, ownerText.replace('if (!doubleMoveName) return', 'if (doubleMoveName) return')), /frozen callback/)
  assert.throws(() => checkOwner(appText, ownerText.replace('  return { doubleAttackerSlot', "  React.useLayoutEffect(() => { setDoubleMoveName('new-sync') }, [])\n  return { doubleAttackerSlot")), /frozen legacy file/)
})

test('set-state-in-effect exception applies to exact owner file only', async () => {
  const eslint = new ESLint({ overrideConfigFile: 'eslint.config.mjs' })
  const [owner, app, peer] = await Promise.all([
    eslint.calculateConfigForFile('src/features/double/useDoubleLegacySelection.ts'),
    eslint.calculateConfigForFile('src/App.tsx'),
    eslint.calculateConfigForFile('src/features/party/usePartyEditor.ts'),
  ])
  assert.equal(owner.rules['react-hooks/set-state-in-effect'][0], 0)
  assert.equal(app.rules['react-hooks/set-state-in-effect'][0], 2)
  assert.equal(peer.rules['react-hooks/set-state-in-effect'][0], 2)
  for (const config of [owner, app, peer]) {
    assert.equal(config.linterOptions.noInlineConfig, true)
    assert.equal(config.linterOptions.reportUnusedDisableDirectives, 2)
  }
  checkExceptionScope(eslintConfig)
  const widened = eslintConfig.map(entry => entry.rules?.['react-hooks/set-state-in-effect'] === 'off' ? { ...entry, files: ['src/features/double/*.ts'] } : entry)
  assert.throws(() => checkExceptionScope(widened), /exact legacy owner/)
  assert.throws(() => checkExceptionScope([...eslintConfig, { files: ['src/App.tsx'], rules: { 'react-hooks/set-state-in-effect': 'off' } }]), /only one legacy exception/)
  assert.equal((await eslint.calculateConfigForFile('src/features/double/newOwner.ts')).rules['react-hooks/set-state-in-effect'][0], 2)
})
