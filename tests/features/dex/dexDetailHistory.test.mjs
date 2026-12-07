import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { dexSelectionId } from '../../../src/features/dex/helpers.ts'
import { DEX_PAGE_SIZE, dexPageScope } from '../../../src/features/dex/dexPagination.ts'
import { normalizeSearchText } from '../../../src/shared/search/pokemonSearch.ts'

const source = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const querySource = readFileSync(new URL('../../../src/features/dex/useDexSearchQuery.ts', import.meta.url), 'utf8')
const queryAst = ts.createSourceFile('useDexSearchQuery.ts', querySource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const commands = new Map()
function findCommand(node) {
  if (ts.isVariableDeclaration(node) && ['openDetailQuery', 'restoreRouteQuery'].includes(node.name.getText(queryAst))) commands.set(node.name.getText(queryAst), node.initializer.arguments[0].getText(queryAst))
  ts.forEachChild(node, findCommand)
}
findCommand(queryAst)
assert.equal(commands.size, 2)
const routeSource = readFileSync(new URL('../../../src/app/routeState.ts', import.meta.url), 'utf8')
const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const routeAst = ts.createSourceFile('routeState.ts', routeSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const declarations = new Map()
function visit(node) {
  if (node.name && (ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && ['isHistoryStateRecord', 'syncViewStateToUrl', 'pushDexDetailHistory', 'openDexPokemonDetail', 'openDexMoveDetail', 'restoreRoute'].includes(node.name.getText(node.getSourceFile()))) declarations.set(node.name.getText(node.getSourceFile()), node)
  ts.forEachChild(node, visit)
}
visit(ast)
visit(routeAst)
const code = ts.transpileModule('globalThis.openDetailQuery = ' + commands.get('openDetailQuery') + '; globalThis.restoreRouteQuery = ' + commands.get('restoreRouteQuery') + ';\n' + [...declarations.values()].map(node => node.getText(node.getSourceFile()).replace(/^export /, '')).join('\n') + '\nglobalThis.openPokemon = openDexPokemonDetail; globalThis.openMove = openDexMoveDetail; globalThis.sync = syncViewStateToUrl; globalThis.restore = restoreRoute;', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

function harness() {
  let current = 0
  let onRestore = () => {}
  const entries = ['https://example.test/#/dex?dexTab=pokemon&q=후딘&uq=후딘&sel=pokemon%3Aalakazam']
  const historyStates = [null]
  const pagination = []
  const libraryScrollRef = { current: 99 }
  const location = { get href() { return entries[current] }, get hash() { return new URL(entries[current]).hash } }
  const history = {
    get state() { return historyStates[current] },
    pushState(data, _title, url) { entries.splice(++current); historyStates.splice(current); entries.push(String(url)); historyStates.push(data) },
    replaceState(data, _title, url) { entries[current] = String(url); historyStates[current] = data },
    back() { if (current > 0) { current--; onRestore() } },
    forward() { if (current < entries.length - 1) { current++; onRestore() } },
  }
  const state = { mode: 'pokemon', query: '후딘', selection: 'pokemon:alakazam' }
  const parseViewStateFromUrl = () => {
    const route = new URL(location.hash.slice(1), 'https://example.test')
    return { mainSection: 'dex', dexSearchMode: route.searchParams.get('dexTab'), dexSearch: route.searchParams.get('q'), dexUnifiedSearch: route.searchParams.get('uq'), dexSelectedValue: route.searchParams.get('sel') }
  }
  const context = vm.createContext({ URL, URLSearchParams, window: { location, history }, dexSelectionId, parseViewStateFromUrl, lastSpeedLineRoute: { current: null }, setMainSection(){}, setLibrarySourceId(){}, setLibraryLanguage(){}, setLibraryFormat(){}, setLibraryQuery(){}, setLibraryContentKind(){}, setActiveTab(){}, setSampleWorkbenchTab(){}, setSelectedMy(){}, setSelectedOpp(){}, party: [], opponents: [], sanitizeSelectedIndex(){}, restoringDexRoute: { current: null }, pendingDexScrollRestore: { current: null }, restoringLibraryRoute: { current: null }, writeLibraryContext(){}, siteLanguage: 'ko', hideHoverTooltip(){}, searchDisplayLabel: key => key === 'mega-alakazam' ? '메가후딘' : key,
    setDexSearchMode: value => { state.mode = value }, setDexSearch(){}, setDexUnifiedSearchDraft: value => { state.query = value }, setDexUnifiedSearch(){}, setDexSelectedValue: value => { state.selection = value },
    React: { useCallback: fn => fn },
    DEX_PAGE_SIZE, dexPageScope, normalizeSearchText, libraryScrollRef,
    setDexPagination: value => pagination.push(value),
  })
  vm.runInContext(code, context)
  onRestore = () => context.restore()
  const sync = () => context.sync({ mainSection: 'dex', dexSearchMode: state.mode, dexSearch: state.query, dexUnifiedSearch: state.query, dexSelectedValue: state.selection })
  return { context, history, entries, state, pagination, libraryScrollRef, get href() { return location.href }, sync }
}

test('Dex detail chips preserve atomic category/query/selection and Back/Forward, without a keystroke entry', () => {
  const app = harness()
  app.context.openMove('사이코키네시스'); app.sync()
  assert.equal(app.entries.length, 2)
  assert.match(app.href, /dexTab=move&q=/)
  assert.equal(new URL(new URL(app.href).hash.slice(1), 'https://example.test').searchParams.get('sel'), 'move:사이코키네시스')
  app.context.openPokemon('mega-alakazam'); app.sync()
  assert.equal(app.entries.length, 3)
  assert.match(app.href, /dexTab=pokemon&q=/)
  app.history.back()
  assert.deepEqual({ mode: app.state.mode, query: app.state.query, selection: app.state.selection }, { mode: 'move', query: '사이코키네시스', selection: 'move:사이코키네시스' })
  assert.equal(new URL(new URL(app.href).hash.slice(1), 'https://example.test').searchParams.get('dexTab'), 'move')
  assert.equal(new URL(new URL(app.href).hash.slice(1), 'https://example.test').searchParams.get('q'), '사이코키네시스')
  assert.equal(new URL(new URL(app.href).hash.slice(1), 'https://example.test').searchParams.get('sel'), 'move:사이코키네시스')
  app.history.back()
  assert.deepEqual({ mode: app.state.mode, query: app.state.query, selection: app.state.selection }, { mode: 'pokemon', query: '후딘', selection: 'pokemon:alakazam' })
  assert.equal(new URL(app.href).hash.includes('sel=pokemon%3Aalakazam'), true)
  app.history.forward()
  assert.equal(app.state.mode, 'move')
  assert.equal(new URL(new URL(app.href).hash.slice(1), 'https://example.test').searchParams.get('sel'), 'move:사이코키네시스')
  // Draft URL sync intentionally replaces the current entry rather than pushing per key.
  app.context.setDexUnifiedSearchDraft('other')
  app.sync()
  assert.equal(app.entries.length, 3)
  const scope = dexPageScope('pokemon', normalizeSearchText(''))
  const saved = { dexListScope: scope, dexListCount: DEX_PAGE_SIZE * 2, dexListScroll: 0 }
  const listUrl = 'https://example.test/#/dex?dexTab=pokemon'
  app.history.pushState(saved, '', listUrl)
  app.context.restore()
  assert.equal(app.pagination.length, 1)
  assert.deepEqual({ ...app.pagination[0] }, { scope, count: saved.dexListCount })
  assert.deepEqual({ ...app.context.pendingDexScrollRestore.current }, { scope, count: saved.dexListCount, y: 0 })
  app.history.pushState({ ...saved, dexListScope: 'wrong' }, '', listUrl)
  app.history.back()
  assert.equal(app.context.pendingDexScrollRestore.current.y, 0)
  const restoredCount = app.pagination.length
  app.history.forward()
  assert.equal(app.context.pendingDexScrollRestore.current, null)
  assert.equal(app.pagination.length, restoredCount)
  for (const invalid of [null, 0, 'state', Object.assign([], saved), { ...saved, dexListCount: 0 }]) {
    app.history.replaceState(invalid, '', listUrl)
    app.context.restore()
    assert.equal(app.context.pendingDexScrollRestore.current, null)
    assert.equal(app.pagination.length, restoredCount)
  }
  app.context.parseViewStateFromUrl = () => ({ mainSection: 'sample', sampleWorkbenchTab: 'library' })
  app.history.replaceState({ libraryScroll: 0 }, '', listUrl)
  app.context.restore()
  assert.equal(app.libraryScrollRef.current, 0)
  for (const invalid of [null, [], { libraryScroll: '0' }, { libraryScroll: Number.NaN }]) {
    app.libraryScrollRef.current = 99
    app.history.replaceState(invalid, '', listUrl)
    app.context.restore()
    assert.equal(app.libraryScrollRef.current, 99)
  }
})
