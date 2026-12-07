import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { CHAMPIONS_ITEM_OPTIONS } from '../../../src/domain/champions/championsItems.ts'
import { itemForSpeciesSelection, requiredMegaStone } from '../../../src/domain/champions/itemIdentity.ts'
import { withWholeAppMounted } from '../../support/wholeAppMounted.mjs'

const source = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const declarations = new Map()
function visit(node) {
  if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name && ['selectSpecies', 'saveCurrentSample'].includes(node.name.getText(ast))) declarations.set(node.name.getText(ast), node)
  ts.forEachChild(node, visit)
}
visit(ast)
const transpile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
function builder(initialKey, initialItem) {
  const rows = new Map([
    ['mega-gyarados', { name_ko: '메가갸라도스' }],
    ['mega-garchomp', { name_ko: '메가한카리아스' }],
    ['cinderace', { name_ko: '에이스번' }],
  ])
  const state = { forge: { key: initialKey, item: initialItem, ability: 'prior', evs: {}, config: { nature: 'jolly' }, tuning: {} }, saved: [] }
  const set = field => update => { state[field] = typeof update === 'function' ? update(state[field]) : update }
  const context = vm.createContext({ indexByKey: rows, CHAMPIONS_ITEM_OPTIONS, itemForSpeciesSelection, megaStoneForKey: requiredMegaStone, sampleForge: state.forge, siteLanguage: 'ko', confirmedMovesByKey: {}, Date,
    defaultAbilityForKey: () => 'new', defaultNatureForKey: () => 'jolly', displayItemLabel: value => value, visibleChampionsItem: (_key, value) => value, searchDisplayLabel: key => key,
    setSampleForge: update => { set('forge')(update); context.sampleForge = state.forge }, setSampleLockedMoves(){}, setSampleSearch(){}, setActiveSearchField(){}, setSavedSamples: set('saved'), setSampleLabelDraft(){},
    sampleLabelDraft: 'sample', sampleLockedMoves: [], sampleRow: {}, displayName: () => 'sample', natureLabel: () => 'jolly',
  })
  const names = ['selectSpecies', 'saveCurrentSample']
  vm.runInContext(transpile(names.filter(name => declarations.has(name)).map(name => declarations.get(name).getText(ast)).join('\n') + '\nglobalThis.select = selectSpecies; globalThis.save = saveCurrentSample;'), context)
  return { state, select: key => context.select('sample', 0, key), save: () => context.save(() => Date.now()) }
}

test('Builder selected Mega to ordinary clears incompatible stone before saving', async () => {
  const app = builder('mega-gyarados', '갸라도스나이트')
  app.select('cinderace')
  assert.equal(app.state.forge.item, '')
  assert.equal(app.state.forge.key, 'cinderace')
  app.save()
  assert.equal(app.state.saved[0].member.item, '')
  await withWholeAppMounted(async (scope) => {
    const { act, window } = scope
    const card = window.document.querySelector('#sample-builder-card')
    assert.ok(card, 'real Builder mounted')
    const itemTrigger = () => [...card.querySelectorAll('.party-meta-chip-button')].find(button => button.getAttribute('aria-label')?.startsWith('도구:'))
    assert.match(itemTrigger().getAttribute('aria-label'), /갸라도스나이트/)
    await act(async () => itemTrigger().click())
    assert.ok(window.document.querySelector('.build-fields-popover input[readonly]'), 'fixed Mega item input open')
    await act(async () => scope.current.selectSpecies('sample', 0, 'cinderace'))
    assert.equal(scope.current.sampleForge.key, 'cinderace')
    assert.equal(scope.current.sampleForge.item, '')
    assert.equal(window.document.querySelector('.build-fields-popover'), null, 'old item draft closes on species identity')
    assert.match(itemTrigger().getAttribute('aria-label'), /미선택/)
    await act(async () => itemTrigger().click())
    assert.equal(window.document.querySelector('.build-fields-popover input').value, '', 'visible item draft cleared')
  }, { route: '#/sample-builder?sampleTab=builder', persisted: { mainSection: 'sample', sampleWorkbenchTab: 'builder', sampleForge: { key: 'mega-gyarados', item: '갸라도스나이트' } } })
})

test('Builder selected Mega to different Mega equips destination stone', () => {
  const app = builder('mega-gyarados', '갸라도스나이트')
  app.select('mega-garchomp')
  assert.equal(app.state.forge.item, '한카리아스나이트')
  app.save()
  assert.equal(app.state.saved[0].member.item, '한카리아스나이트')
})

test('Builder ordinary legal item survives selecting another ordinary species', () => {
  const app = builder('cinderace', 'こだわりスカーフ')
  app.select('garchomp')
  assert.equal(app.state.forge.item, 'こだわりスカーフ')
})
