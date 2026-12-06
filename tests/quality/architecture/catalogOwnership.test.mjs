import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { createSsrServer } from '../../support/ssrServer.mjs'

const root = path.resolve(new URL('../../..', import.meta.url).pathname)
const catalog = 'src/adapters/catalog/learnsetState.ts'
const labels = 'src/domain/champions/typeLabels.ts'
const old = 'src/features/damage/quickPresentation.ts'
const formatter = 'src/shared/display/formatters.ts'
const roster = 'src/adapters/catalog/roster.ts'
const read = name => fs.readFileSync(path.join(root, name), 'utf8')
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
const files = parsed.fileNames.filter(name => name.startsWith(path.join(root, 'src') + path.sep))
const relative = name => path.relative(root, name).replaceAll(path.sep, '/')
function graph(overrides = {}) {
  const edges = [], declarations = new Map()
  for (const file of files) {
    const from = relative(file), text = overrides[from] ?? read(from)
    const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    for (const statement of ast.statements) {
      if (ts.isTypeAliasDeclaration(statement) && ['MovePoolState', 'SharedPoolState'].includes(statement.name.text)) declarations.set(statement.name.text, [...(declarations.get(statement.name.text) ?? []), from])
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const specifier = statement.moduleSpecifier.text
      const resolved = ts.resolveModuleName(specifier, file, parsed.options, ts.sys).resolvedModule?.resolvedFileName
      if (!resolved || !resolved.startsWith(path.join(root, 'src') + path.sep)) continue
      const clause = statement.importClause
      const names = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements.map(item => item.name.text) : []
      const runtime = !clause?.isTypeOnly && (!names.length || !clause?.namedBindings || !ts.isNamedImports(clause.namedBindings) || clause.namedBindings.elements.some(item => !item.isTypeOnly && !['MovePoolState', 'SharedPoolState'].includes(item.name.text)))
      edges.push({ from, to: relative(resolved), names, runtime })
    }
  }
  return { edges, declarations }
}
function verifyOwnership({ edges, declarations }) {
  for (const name of ['MovePoolState', 'SharedPoolState']) {
    assert.deepEqual(declarations.get(name), [catalog], `${name} has exactly one catalog owner`)
    const consumers = edges.filter(edge => edge.names.includes(name))
    assert.ok(consumers.length >= (name === 'MovePoolState' ? 4 : 8), `${name} retains actual consumers`)
    assert.ok(consumers.every(edge => edge.to === catalog), `${name} consumers import catalog directly`)
  }
  assert.ok(!edges.some(edge => edge.from.startsWith('src/adapters/') && edge.to.startsWith('src/features/')), 'adapters never depend on feature presentations')
  assert.ok(edges.some(edge => edge.from === roster && edge.to === labels && edge.runtime))
  assert.ok(edges.some(edge => edge.from === 'src/App.tsx' && edge.to === labels && edge.runtime))
  assert.ok(!edges.some(edge => edge.from === roster && edge.to === formatter))
  assert.ok(edges.some(edge => edge.from === formatter && edge.to === roster && edge.runtime))
  assert.ok(!edges.some(edge => edge.from === labels && edge.to === formatter))
  assert.match(read(labels), /export const TYPE_KO_BY_KEY: Record<string, string> = typeKoLabels/)
  assert.doesNotMatch(read(formatter), /TYPE_KO_BY_KEY|typeKoLabels/)
}

test('resolved imports have single owners and remove the roster-formatters runtime cycle', () => {
  verifyOwnership(graph())
})

test('structural contract rejects old type owner, duplicate owner, and the old runtime edge', () => {
  const baseline = graph()
  assert.throws(() => verifyOwnership(graph({ [old]: `${read(old)}\nexport type SharedPoolState = { status: 'ready' }` })), /exactly one catalog owner/)
  assert.throws(() => verifyOwnership(graph({ 'src/adapters/catalog/movePresentation.ts': read('src/adapters/catalog/movePresentation.ts').replace("'./learnsetState'", "'../../features/damage/quickPresentation.ts'") })), /directly/)
  assert.throws(() => verifyOwnership({ ...baseline, edges: [...baseline.edges, { from: roster, to: formatter, runtime: true, names: ['TYPE_KO_BY_KEY'] }] }), /assert\.ok\(!edges\.some\(edge => edge\.from === roster && edge\.to === formatter\)\)/)
})

test('all 18 type labels and form row output remain identical to source JSON', async () => {
  const expected = JSON.parse(read('src/assets/typeKoLabels.json'))
  let server
  try {
    server = await createSsrServer({ root, server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
    const { TYPE_KO_BY_KEY } = await server.ssrLoadModule('/' + labels)
    const { makeFormRow, baseRows } = await server.ssrLoadModule('/' + roster)
    assert.deepEqual(TYPE_KO_BY_KEY, expected)
    const base = baseRows[0]
    const row = makeFormRow(base, { ...base, key: 'ownership-fixture', types: [...Object.keys(expected), 'unknown'], spriteId: 1 })
    assert.deepEqual(row.types_ko, [...Object.values(expected), 'unknown'])
  } finally { await server?.close() }
})