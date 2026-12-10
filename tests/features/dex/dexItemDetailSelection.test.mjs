import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { CHAMPIONS_ITEM_OPTIONS, CHAMPIONS_ITEM_ALIASES, localizedChampionsItemLabel } from '../../../src/domain/champions/championsItems.ts'
import { canonicalHeldItem, classifyHeldItem, requiredMegaStone } from '../../../src/domain/champions/itemIdentity.ts'
import { championsData, additionalFormSpecs } from '../../../src/domain/champions/effectiveRoster.ts'
import { parseDexSelectionId } from '../../../src/features/dex/helpers.ts'

const descriptions = JSON.parse(readFileSync(new URL('../../../src/canonical-data/dex/dexDescriptions.json', import.meta.url), 'utf8'))
const ownerText = readFileSync(new URL('../../../src/features/dex/searchResults.ts', import.meta.url), 'utf8')
const ownerAst = ts.createSourceFile('searchResults.ts', ownerText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const dataAst = ts.createSourceFile('data.ts', readFileSync(new URL('../../../src/adapters/catalog/data.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true)
function declaration(ast, name) {
  let found
  function visit(node) {
    if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name?.getText(ast) === name) found = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.ok(found, `${name} must exist`)
  return found.getText(ast).replace(/^export /, '')
}
const program = ts.transpileModule(`
  const canonicalChampionsItemName = canonicalHeldItem;
  ${declaration(dataAst, 'normalizeSearchText')}
  let itemIndexCache = null;
  ${declaration(dataAst, 'offeredItemKeys')};
  ${declaration(dataAst, 'getItemIndexSync')}
  ${declaration(dataAst, 'resolveItemInfo')}
  ${(() => {
    let node
    function visit(n) {
      if (ts.isFunctionDeclaration(n) && n.name?.text === 'resolveDexSelectedResult') node = n
      ts.forEachChild(n, visit)
    }
    visit(ownerAst)
    assert.ok(node)
    return node.getText(ownerAst).replace(/^export /, '')
  })()};
  globalThis.resolve = () => resolveDexSelectedResult(dexSelectedValue, dexSearchMode);
`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
function selected(raw, overrides = {}) {
  const context = vm.createContext({
    CHAMPIONS_ITEM_OPTIONS, CHAMPIONS_ITEM_ALIASES, localizedChampionsItemLabel, canonicalHeldItem,
    classifyHeldItem, requiredMegaStone, championsData, additionalFormSpecs,
    getDexDescriptionsSync: () => descriptions,
    dexSelectedValue: `item:${raw}`, dexSearchMode: 'item',
    parseDexSelectionId, dexSelectionId: (kind, key) => `${kind}:${key}`,
    indexByKey: new Map(), MOVE_META_BY_NAME: {}, ABILITY_INDEX: { byKey: new Map() },
    ...overrides,
  })
  vm.runInContext(program, context)
  return context.resolve()
}

test('Japanese item card opens detail with pinned primary text', () => {
  assert.equal(CHAMPIONS_ITEM_OPTIONS[0], 'あついいわ')
  assert.ok(descriptions.items['あついいわ']?.text.ko.summary)
  const result = selected('あついいわ')
  assert.equal(result?.kind, 'item')
  assert.equal(result?.item, 'あついいわ')
  assert.equal(result?.id, 'item:あついいわ')
})

test('documented KO and EN item aliases resolve without changing the source selection', () => {
  for (const raw of ['뜨거운바위', 'Heat Rock']) {
    assert.ok(CHAMPIONS_ITEM_ALIASES['あついいわ'].includes(raw))
    assert.equal(selected(raw)?.item, raw)
  }
  assert.equal(selected('후디나이트')?.item, '후디나이트')
  assert.equal(selected('Alakazite')?.item, 'Alakazite')
})

test('a description-backed entry and a roster-only item outside search results remain selectable', () => {
  assert.equal(selected('왕의징표석')?.item, '왕의징표석')
  assert.equal(selected(CHAMPIONS_ITEM_OPTIONS.at(-1), { dexItemOptions: [], dexAllResults: [], dexQueryPending: true })?.item, CHAMPIONS_ITEM_OPTIONS.at(-1))
})

test('unknown token and mismatched category show recovery while M-D aliases stay selectable', () => {
  assert.equal(selected('not-a-dex-item'), null)
  assert.equal(selected('あついいわ', { dexSearchMode: 'pokemon' }), null)
  for (const raw of ['とつげきチョッキ', '돌격조끼', 'Assault Vest']) assert.equal(selected(raw)?.item, raw)
})
