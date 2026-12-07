import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const text = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('App.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
function owner(name) {
  let result
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) result = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.ok(result, `actual App owner ${name}`)
  return result
}
const names = ['dexListHref', 'dexDetailHref', 'dexBrowseCards']
const declarations = names.map(name => `const ${owner(name).getText(ast)};`).join('\n')
const code = ts.transpileModule(`function Harness({ onRender, helpers }) {
  const [dexSearchMode, setMode] = React.useState('pokemon');
  const [dexUnifiedSearchDraft, setQuery] = React.useState('  A & B  ');
  const [siteLanguage, setLanguage] = React.useState('ko');
  const [unrelated, setUnrelated] = React.useState(0);
  const dexBrowseResults = React.useMemo(() => helpers.results, []);
  const { dexSelectionId, searchDisplayLabel, displayItemLabel, displayTypeName, displayMoveCategoryName, resolvedMovePower, abilityDisplayName, itemSpriteSrc, indexByKey } = helpers;
  const lt = React.useCallback(value => value, []);
  ${declarations}
  onRender({ dexDetailHref, dexBrowseCards, dexListHref, unrelated, setMode, setQuery, setLanguage, setUnrelated });
  return React.createElement('div', null, dexBrowseCards.map(card => React.createElement('a', {key: card.id, href: card.href}, card.label)));
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const Harness = new Function('React', `${code}; return Harness`)(React)

async function mounted(helpers, check) {
  const window = new Window({ url: 'https://example.test/#/dex' })
  const old = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT }
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const container = window.document.createElement('div')
  window.document.body.append(container)
  const root = createRoot(container)
  let current
  const render = async () => { await act(async () => root.render(React.createElement(Harness, {helpers, onRender: value => { current = value} }))); return current }
  const update = async (name, value) => { await act(async () => current[name](value)); return current }
  try { await render(); await check({render, update, window, get current() {return current}}) }
  finally { await act(async () => root.unmount()); await window.happyDOM.close(); Object.assign(globalThis, old) }
}

test('actual Dex owner keeps detail callback and cards stable across unrelated mounted renders', async () => {
  const helpers = { results: [], dexSelectionId: (kind, key) => `${kind}:${key}` }
  await mounted(helpers, async h => {
    const before = h.current
    await h.update('setUnrelated', 1)
    assert.strictEqual(h.current.dexDetailHref, before.dexDetailHref, 'detail producer reference')
    assert.strictEqual(h.current.dexBrowseCards, before.dexBrowseCards, 'card projection reference')
    await h.render()
    assert.strictEqual(h.current.dexBrowseCards, before.dexBrowseCards)
  })
})

test('actual mounted Dex owner refreshes native category links, default labels, and q/uq/sel ordering', async () => {
  const server = await createSsrServer({server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
  try {
    const [formats, items, dex, roster, abilities] = await Promise.all([
      server.ssrLoadModule('/src/shared/display/formatters.ts'),
      server.ssrLoadModule('/src/shared/display/itemPresentation.ts'),
      server.ssrLoadModule('/src/features/dex/helpers.ts'),
      server.ssrLoadModule('/src/adapters/catalog/roster.ts'),
      server.ssrLoadModule('/src/shared/display/abilityPresentation.ts'),
    ])
    const pokemon = [...roster.indexByKey.values()].find(row => row.key && row.name_en)
    assert.ok(pokemon)
    const results = [
      {id:`pokemon:${pokemon.key}`,kind:'pokemon',key:pokemon.key,row:pokemon},
      {id:'move:볼가득넣기',kind:'move',key:'볼가득넣기',name:'볼가득넣기',meta:{type:'normal',category:null,power:null,pp:null}},
      {id:'ability:levitate',kind:'ability',key:'levitate',koLabel:'부유',pokemonKeys:[]},
      {id:'item:Leftovers',kind:'item',key:'Leftovers',item:'Leftovers',previewText:''},
    ]
    const helpers = { ...formats, ...items, ...abilities, dexSelectionId:dex.dexSelectionId, indexByKey:roster.indexByKey, results,
      displayTypeName: type => type ?? '', resolvedMovePower: meta => meta?.power ?? 0 }
    await mounted(helpers, async h => {
      const verify = (mode, query, language) => {
        const links = [...h.window.document.querySelectorAll('a')]
        assert.equal(links.length, 4)
        for (const [index, result] of results.entries()) {
          const label = result.kind === 'pokemon' ? formats.searchDisplayLabel(result.key, language) : result.kind === 'item' ? items.displayItemLabel(result.key, language) : result.key
          const params = new URLSearchParams()
          params.set('dexTab', mode)
          if (query.trim()) { params.set('q', query.trim()); params.set('uq', query.trim()) }
          params.set('dexTab', result.kind)
          if (result.kind !== mode) { params.set('q', label); params.set('uq', label) }
          params.set('sel', dex.dexSelectionId(result.kind, result.key))
          assert.equal(links[index].getAttribute('href'), `#/dex?${params}`, `${mode}/${language}/${result.kind}`)
          assert.equal(h.current.dexBrowseCards[index].href, links[index].getAttribute('href'))
        }
      }
      verify('pokemon', '  A & B  ', 'ko')
      const first = h.current
      await h.update('setQuery', '새 검색 ?')
      assert.notStrictEqual(h.current.dexDetailHref, first.dexDetailHref)
      verify('pokemon', '새 검색 ?', 'ko')
      await h.update('setMode', 'move')
      verify('move', '새 검색 ?', 'ko')
      await h.update('setLanguage', 'en')
      verify('move', '새 검색 ?', 'en')
      await h.update('setLanguage', 'ja')
      verify('move', '새 검색 ?', 'ja')
      await h.update('setQuery', '')
      verify('move', '', 'ja')
      for (const result of results) assert.equal(h.current.dexDetailHref(result.kind, result.key), h.current.dexBrowseCards.find(card => card.id === result.id).href)
    })
  } finally { await server.close() }
})

test('actual navigation dependency ownership preserves route listener and stable hook setter origin', () => {
  const detail = owner('dexDetailHref').initializer
  assert.ok(ts.isCallExpression(detail) && detail.expression.getText(ast) === 'React.useCallback')
  assert.deepEqual(detail.arguments[1].elements.map(node => node.getText(ast)), ['dexListHref', 'dexSearchMode', 'siteLanguage'])
  const cards = owner('dexBrowseCards').initializer
  assert.deepEqual(cards.arguments[1].elements.map(node => node.getText(ast)), ['dexBrowseResults', 'dexDetailHref', 'siteLanguage', 'lt'])
  const hook = readFileSync(new URL('../../../src/features/single/useOpponentEntries.ts', import.meta.url), 'utf8')
  assert.match(hook, /\[selectedOpp, setSelectedOpp\] = React\.useState\(initialSelectedOpp\)/)
  const effects = []
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'React.useEffect' && node.getText(ast).includes("window.addEventListener('popstate', restoreRoute)")) effects.push(node)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.equal(effects.length, 1)
  const effect = effects[0]
  assert.deepEqual(effect.arguments[1].elements.map(node => node.getText(ast)), ['party.length', 'opponents.length', 'setSelectedOpp', 'setSelectedMy', 'restoreRouteQuery'])
  const partySelection = readFileSync(new URL('../../../src/features/party/usePartySelection.ts', import.meta.url), 'utf8')
  assert.match(partySelection, /\[selectedMy, setSelectedMy\] = React\.useState\(/)
  const body = effect.arguments[0].getText(ast)
  assert.match(body, /setSelectedOpp\(sanitizeSelectedIndex\(route\.selectedOpp, opponents\.length\)\)/)
  for (const type of ['hashchange', 'popstate']) {
    assert.match(body, new RegExp(`window\\.addEventListener\\('${type}', restoreRoute\\)`))
    assert.match(body, new RegExp(`window\\.removeEventListener\\('${type}', restoreRoute\\)`))
  }
  assert.match(body, /savedCount >= DEX_PAGE_SIZE/)
  assert.match(body, /pendingDexScrollRestore\.current = \{ scope, count: savedCount, y: savedScroll \}/)
})
