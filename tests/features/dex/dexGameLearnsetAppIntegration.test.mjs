import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { createSsrServer } from '../../support/ssrServer.mjs'

const app = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const source = ts.createSourceFile('App.tsx', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const owner = readFileSync(new URL('../../../src/domain/champions/sharedLearnsets.ts', import.meta.url), 'utf8')
let selectedKey, selectedPool, requestEffect
function find(node) {
  if (ts.isVariableDeclaration(node)) {
    if (node.name.getText(source) === 'dexSelectedKey') selectedKey = node.initializer
    if (node.name.getText(source) === 'dexSelectedPool') selectedPool = node.initializer
  }
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'React.useEffect' &&
      node.arguments[1]?.getText(source) === '[dexSelectedKey]') requestEffect = node.arguments[0]
  ts.forEachChild(node, find)
}
find(source)
assert.ok(selectedKey && selectedPool && requestEffect, 'actual Dex key, request effect, and UI projection exist')

async function runEffect(key) {
  const server = await createSsrServer({ appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
  try {
    const producer = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts')
    const context = { mainSection: 'dex', dexSelectedRow: { key }, requestFormLearnset: producer.requestFormLearnset,
      getFormLearnsetSnapshot: producer.getFormLearnsetSnapshot }
    const expressions = `globalThis.selectedKey = ${selectedKey.getText(source)};
      globalThis.run = ${requestEffect.getText(source)};
      globalThis.project = (dexFormSnapshot) => ${selectedPool.getText(source)};`
    vm.runInNewContext(ts.transpileModule(expressions, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
    assert.equal(context.selectedKey, key)
    assert.equal(producer.getFormLearnsetSnapshot(key).status, 'idle')
    vm.runInNewContext('const dexSelectedKey = globalThis.selectedKey; globalThis.run()', context)
    assert.equal(producer.getFormLearnsetSnapshot(key).status, 'loading', 'App effect itself starts canonical I/O')
    await producer.requestFormLearnset(key)
    return context.project(producer.getFormLearnsetSnapshot(key))
  } finally { await server.close() }
}

test('the actual App Dex effect loads the dated game learnset rather than historical seed', async () => {
  assert.match(owner, /import\('\.\.\/\.\.\/canonical-data\/champions\/dexGameLearnsets\.json'\)/)
  assert.match(app, /provenance=\{dexSelectedPool\?\.provenance\}/)
  const result = await runEffect('rotom')
  assert.equal(result.status, 'ready')
  assert.equal(result.moves.length, 42)
  assert.equal(result.provenance.date, '2026-09-09')
})

test('the actual App Dex effect does not turn an ambiguous form into a historical ready pool', async () => {
  const result = await runEffect('mega-meowstic')
  assert.equal(result.status, 'missing')
  assert.equal(result.moves.length, 0)
  assert.equal(result.provenance.reason, 'ambiguous-form')
})

test('explicit failed-module retry reloads the same route rather than reusing a rejected import', () => {
  let retry
  function findRetry(node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(source) === 'DexMovePoolSection') {
      retry = node.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(source) === 'onRetry')?.initializer.expression
    }
    ts.forEachChild(node, findRetry)
  }
  findRetry(source)
  assert.ok(retry)
  let reloads = 0
  const context = { window: { location: { reload: () => { reloads++ } } } }
  const output = ts.transpileModule(`globalThis.retry = ${retry.getText(source)}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(output, context)
  context.retry()
  assert.equal(reloads, 1)
})
