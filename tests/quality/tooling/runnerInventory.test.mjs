import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { discoverTests, validateInventory, validateEvents } from '../../../scripts/quality/test-inventory.mjs'

const fixture = (fn) => {
  const root = mkdtempSync(join(tmpdir(), 'inventory-'))
  try { return fn(root) } finally { rmSync(root, { recursive: true, force: true }) }
}
const entry = (path, titles = ['original']) => ({ id: 'stable-1', path, titles: titles.map(name => ({ name, nesting: 0 })) })
const event = (type, file, name, nesting = 0) => ({ type, data: { file, name, nesting } })
const summary = (tests) => ({ type: 'test:summary', data: { success: true, counts: { tests, passed: tests, failed: 0, skipped: 0, todo: 0, cancelled: 0 } } })

test('runner explicitly preserves parallel file execution rather than hiding shared-resource races', () => {
  const runner = readFileSync(new URL('../../../scripts/quality/run-tests.mjs', import.meta.url), 'utf8')
  assert.match(runner, /collectTests\(files\.map\(path => resolve\(root, path\)\)\)/)
  const source = readFileSync(new URL('../../../scripts/quality/test-runner.mjs', import.meta.url), 'utf8')
  const runnerOptions = text => {
    const ast = ts.createSourceFile('run-tests.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    const enabled = new Set()
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'run') {
        const options = node.arguments[0]
        if (options && ts.isObjectLiteralExpression(options)) {
          for (const property of options.properties) if (ts.isPropertyAssignment(property)) enabled.add(`${property.name.getText(ast)}:${property.initializer.getText(ast)}`)
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
    return enabled
  }
  assert.ok(runnerOptions(source).has('concurrency:true'), 'node:test run() defaults to serial execution; preserve CLI parallelism explicitly')
  assert.equal(runnerOptions(source.replace('concurrency: true', 'concurrency: false')).has('concurrency:true'), false)
  assert.equal(runnerOptions(source.replace('concurrency: true, ', '')).has('concurrency:true'), false)
  assert.ok(runnerOptions(source).has("isolation:'process'"))
  assert.equal(runnerOptions(source.replace("isolation: 'process', ", '')).has("isolation:'process'"), false)
  assert.ok(runnerOptions(source).has('timeout:budget'))
  assert.equal(runnerOptions(source.replace('timeout: budget, ', '')).has('timeout:budget'), false)
  assert.ok(runnerOptions(source).has('signal:controller.signal'))
})

test('recursive discovery excludes support and fixture files and rejects empty trees', () => fixture(root => {
  mkdirSync(join(root, 'tests', 'domain'), { recursive: true })
  mkdirSync(join(root, 'tests', 'support'))
  mkdirSync(join(root, 'tests', 'fixtures'))
  writeFileSync(join(root, 'tests', 'domain', 'real.test.mjs'), '')
  writeFileSync(join(root, 'tests', 'support', 'helper.test.mjs'), '')
  writeFileSync(join(root, 'tests', 'fixtures', 'nested.test.mjs'), '')
  assert.deepEqual(discoverTests(root), ['tests/domain/real.test.mjs'])
  rmSync(join(root, 'tests', 'domain', 'real.test.mjs'))
  assert.throws(() => discoverTests(root), /No tests discovered/)
}))

test('inventory fails missing file, duplicate id, duplicate path and unexpected test path', () => {
  assert.throws(() => validateInventory(['tests/new.test.mjs'], [entry('tests/old.test.mjs')]), /missing|unexpected/i)
  assert.throws(() => validateInventory(['tests/old.test.mjs'], [entry('tests/old.test.mjs'), entry('tests/old.test.mjs')]), /duplicate/i)
  assert.throws(() => validateInventory(['tests/old.test.mjs', 'tests/new.test.mjs'], [entry('tests/old.test.mjs')]), /unexpected/i)
  assert.throws(() => validateInventory(['tests/old.test.mjs'], [entry('../wrong.test.mjs')]), /invalid|path/i)
})

test('actual event multiset refuses missing title even if a new test compensates', () => {
  const base = [entry('tests/old.test.mjs', ['original'])]
  const events = [event('test:start', 'tests/old.test.mjs', 'replacement'), event('test:pass', 'tests/old.test.mjs', 'replacement'), summary(1)]
  assert.throws(() => validateEvents(events, base), /missing title/i)
})

test('actual event multiset rejects skipped, failed, malformed summaries and nesting changes', () => {
  const base = [entry('tests/old.test.mjs')]
  for (const type of ['test:skip', 'test:fail', 'test:cancel', 'test:todo']) {
    assert.throws(() => validateEvents([event('test:start', 'tests/old.test.mjs', 'original'), event(type, 'tests/old.test.mjs', 'original'), summary(1)], base))
  }
  assert.throws(() => validateEvents([event('test:start', 'tests/old.test.mjs', 'original', 1), event('test:pass', 'tests/old.test.mjs', 'original', 1), summary(1)], base), /missing title/i)
  assert.throws(() => validateEvents([event('test:start', 'tests/old.test.mjs', 'original'), event('test:pass', 'tests/old.test.mjs', 'original'), summary(2)], base))
})

test('runner rejects ENOSPC diagnostics instead of ignoring resource exhaustion', () => {
  const base = [entry('tests/old.test.mjs')]
  const events = [event('test:start', 'tests/old.test.mjs', 'original'), event('test:pass', 'tests/old.test.mjs', 'original'), { type: 'test:stderr', data: { message: 'ENOSPC: System limit for number of file watchers reached' } }, summary(1)]
  assert.throws(() => validateEvents(events, base), /ENOSPC/)
})

test('passing summary cannot accept Vite dep-scan cancellation diagnostics including ANSI output', () => {
  const base = [entry('tests/old.test.mjs')]
  const passed = [event('test:start', 'tests/old.test.mjs', 'original'), event('test:pass', 'tests/old.test.mjs', 'original')]
  const prefix = '(!) Failed to run dependency scan. Skipping dependency pre-bundling. Error:   Failed to scan for dependencies from entries:'
  const colored = '  \x1b[31m✘ \x1b[41;31m[\x1b[41;97mERROR\x1b[41;31m]\x1b[0m \x1b[1mThe server is being restarted or closed. Request is outdated\x1b[0m \x1b[1m\x1b[35m[plugin vite:dep-scan]\x1b[0m'
  for (const type of ['test:stderr', 'test:diagnostic']) {
    for (const message of [prefix, colored]) {
      assert.throws(() => validateEvents([...passed, { type, data: { message } }, summary(1)], base), /dep-scan|dependency scan/i)
    }
  }
})

test('baseline titles retain multiplicity and permit only explicitly recorded new tests', () => {
  const base = [entry('tests/old.test.mjs', ['same', 'same'])]
  const events = [event('test:start', 'tests/old.test.mjs', 'same'), event('test:pass', 'tests/old.test.mjs', 'same'), summary(1)]
  assert.throws(() => validateEvents(events, base), /missing title/i)
  const newBase = [entry('tests/old.test.mjs', ['same'])]
  assert.equal(validateEvents(events, newBase).passed, 1)
  const additions = [event('test:start', 'tests/old.test.mjs', 'same'), event('test:pass', 'tests/old.test.mjs', 'same'), event('test:start', 'tests/old.test.mjs', 'added'), event('test:pass', 'tests/old.test.mjs', 'added'), summary(2)]
  assert.throws(() => validateEvents(additions, newBase), /unexpected title/i)
  assert.equal(validateEvents(additions, newBase, { allowNew: true }).passed, 2)
  assert.throws(() => validateEvents([event('test:start', 'tests/old.test.mjs', 'replacement'), event('test:pass', 'tests/old.test.mjs', 'replacement'), summary(1)], newBase, { allowNew: true }), /missing title/i)
})
