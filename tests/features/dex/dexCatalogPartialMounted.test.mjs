import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const text = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const source = ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const names = ['dexCatalogInputs', 'dexMoveOptions', 'dexAbilityOptions', 'dexItemOptions', 'dexAllResults']
const declarations = new Map()
let producerEffect
function visit(node) {
  if (ts.isVariableStatement(node)) {
    for (const declaration of node.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && names.includes(declaration.name.text)) declarations.set(declaration.name.text, node)
      if (ts.isArrayBindingPattern(declaration.name) && declaration.name.elements[0]?.name?.getText(source) === 'dexCatalogInputs') declarations.set('dexCatalogInputs', node)
    }
  }
  if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(source) === 'React.useEffect' && node.getText(source).includes('loadUsageTopMovesByKey()') && node.getText(source).includes('loadMoveMetaByName()') && node.getText(source).includes('loadDexDescriptions()')) {
    assert.equal(producerEffect, undefined, 'one App catalog producer effect')
    producerEffect = node
  }
  ts.forEachChild(node, visit)
}
visit(source)
assert.ok(producerEffect, 'actual App catalog producer effect exists')
for (const name of names) assert.ok(declarations.has(name), `actual App ${name} declaration exists`)
const owner = [declarations.get('dexCatalogInputs'), producerEffect, ...names.slice(1).map(name => declarations.get(name))].map(node => node.getText(source)).join('\n')
const compiled = ts.transpileModule(`function CatalogOwner({ catalog, search, onRender }) {
  const { getDexCatalogSearchInputs, loadMoveMetaByName, loadUsageTopMovesByKey, loadDexDescriptions } = catalog;
  const { filterDexMoveOptions, filterDexAbilityOptions, filterDexItemOptions, buildDexAllResults } = search;
  const mainSection = 'dex';
  const [deferredDexSearch, setDeferredDexSearch] = React.useState('');
  const [deferredDexUnifiedSearch, setDeferredDexUnifiedSearch] = React.useState('');
  const [siteLanguage, setSiteLanguage] = React.useState('en');
  ${owner}
  onRender({ setDeferredDexSearch, setDeferredDexUnifiedSearch, setSiteLanguage, dexMoveOptions, dexAbilityOptions, dexItemOptions, dexAllResults });
  return React.createElement('output', null, JSON.stringify({ moves: dexMoveOptions.map(x => x.key), abilities: dexAbilityOptions.map(x => x.key), items: dexItemOptions, all: dexAllResults.map(x => x.id) }));
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const CatalogOwner = new Function('React', `${compiled}; return CatalogOwner`)(React)

test('mounted App catalog memo inputs refresh on actual metadata and descriptions while actual usage import remains pending', async () => {
  let releaseUsage
  const usageGate = new Promise(resolve => { releaseUsage = resolve })
  let releaseDescriptions
  const descriptionGate = new Promise(resolve => { releaseDescriptions = resolve })
  const server = await createSsrServer({ appType: 'custom', plugins: [{
    name: 'hold-actual-canonical-usage-import', enforce: 'pre',
    async load(id) {
      if (id.endsWith('/src/canonical-data/champions/championsUsageTopMoves.json')) {
        await usageGate
        return readFileSync(new URL('../../../src/canonical-data/champions/championsUsageTopMoves.json', import.meta.url), 'utf8')
      }
      if (id.endsWith('/src/canonical-data/dex/dexDescriptions.json')) {
        await descriptionGate
        return readFileSync(new URL('../../../src/canonical-data/dex/dexDescriptions.json', import.meta.url), 'utf8')
      }
    },
  }] })
  const browser = new Window({ url: 'http://localhost/' })
  const keys = ['window', 'document', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']
  const globals = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, { window: browser, document: browser.document, HTMLElement: browser.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })
  const host = browser.document.createElement('div')
  browser.document.body.append(host)
  const root = createRoot(host)
  const tasks = {}
  const failures = []
  let current
  try {
    const data = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
    const search = await server.ssrLoadModule('/src/features/dex/searchResults.ts')
    assert.equal(Object.keys(data.MOVE_META_BY_NAME).length, 0)
    const initialMoves = new Set(search.filterDexMoveOptions('').map(entry => entry.key))
    const catalog = {
      getDexCatalogSearchInputs: data.getDexCatalogSearchInputs,
      loadMoveMetaByName: () => (tasks.move = data.loadMoveMetaByName()),
      loadUsageTopMovesByKey: () => (tasks.usage = data.loadUsageTopMovesByKey()),
      loadDexDescriptions: () => (tasks.descriptions = data.loadDexDescriptions()),
    }
    await act(async () => { root.render(React.createElement(CatalogOwner, { catalog, search, onRender: value => { current = value } })) })
    for (const key of ['move', 'usage', 'descriptions']) assert.ok(tasks[key], `effect invoked actual ${key} producer before await`)
    await act(async () => { await tasks.move })
    assert.equal(data.getUsageTopMovesSnapshot(), null, 'actual usage producer is still held')
    assert.ok(Object.keys(data.MOVE_META_BY_NAME).length > 0)
    assert.equal(data.getDexDescriptionsReady(), false, 'description producer is independently held')
    const historical = search.filterDexMoveOptions('').find(entry => !initialMoves.has(entry.key))
    assert.ok(historical)
    await act(async () => { current.setDeferredDexSearch(historical.name) })
    assert.ok(JSON.parse(host.querySelector('output').textContent).moves.includes(historical.key), 'actual App move memo refreshes before both unrelated producers finish')
    releaseDescriptions()
    await act(async () => { await tasks.descriptions })
    assert.equal(data.getDexDescriptionsReady(), true)
    await act(async () => { current.setDeferredDexSearch('トレース'); current.setDeferredDexUnifiedSearch('トレース') })
    let displayed = JSON.parse(host.querySelector('output').textContent)
    assert.ok(displayed.abilities.includes('trace'), 'actual App ability memo sees ready descriptions without usage')
    assert.ok(displayed.all.includes('ability:trace'), 'actual App unified memo sees ready descriptions without usage')
    await act(async () => { current.setDeferredDexSearch('Alakazite'); current.setDeferredDexUnifiedSearch('Alakazite') })
    displayed = JSON.parse(host.querySelector('output').textContent)
    assert.ok(displayed.items.includes('후딘나이트'), 'actual App item memo sees canonical stone without usage')
    assert.ok(displayed.all.includes('item:후딘나이트'), 'actual App unified memo sees canonical stone without usage')
  } catch (error) {
    failures.push(error)
  } finally {
    releaseDescriptions()
    releaseUsage()
    try {
      await act(async () => {
        for (const result of await Promise.allSettled(Object.values(tasks))) if (result.status === 'rejected') failures.push(result.reason)
      })
    } catch (error) { failures.push(error) }
    try { await act(async () => root.unmount()) } catch (error) { failures.push(error) }
    try { await server.close() } catch (error) { failures.push(error) }
    try { await browser.happyDOM.close() } catch (error) { failures.push(error) }
    for (const [key, prior] of globals) {
      try {
        if (prior) Object.defineProperty(globalThis, key, prior)
        else if (!Reflect.deleteProperty(globalThis, key)) failures.push(new Error(`Cannot restore global ${key}`))
      } catch (error) { failures.push(error) }
    }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length) throw new AggregateError(failures, 'Catalog regression or fixture cleanup failed', { cause: failures[0] })
})
