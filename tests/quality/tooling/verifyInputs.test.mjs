import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm, lstat, readlink, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Script, createContext } from 'node:vm'
import ts from 'typescript'

async function actualSnapshot(repository) {
  const text = await readFile(new URL('../../../scripts/quality/verify.mjs', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('verify.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const snapshot = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'sourceSnapshot')
  const git = ast.statements.filter(ts.isVariableStatement).flatMap(node => [...node.declarationList.declarations]).find(node => node.name.getText(ast) === 'git')
  assert.ok(snapshot && git?.initializer)
  const context = createContext({ root: repository, execFileSync, readFile, lstat, readlink, join, hash: bytes => createHash('sha256').update(bytes).digest('hex') })
  context.git = new Script(`(${git.initializer.getText(ast)})`).runInContext(context)
  return new Script(`(${snapshot.getText(ast)})`).runInContext(context)()
}

async function fixture(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'verify-inputs-test-'))
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
    git('init', '-q')
    await writeFile(join(dir, 'tracked.mjs'), 'export const value = 1\n')
    await writeFile(join(dir, '.gitignore'), 'ignored.cache\n')
    git('add', '.')
    git('-c', 'user.name=Quality fixture', '-c', 'user.email=quality-fixture@example.invalid', 'commit', '-qm', 'Private infrastructure fixture')
    await fn(dir)
  } finally { await rm(dir, { recursive: true, force: true }) }
}

test('actual source snapshot detects untracked executable input changes', async () => {
  await fixture(async dir => {
    const before = await actualSnapshot(dir)
    await writeFile(join(dir, 'new.mjs'), 'export const value = 2\n')
    const added = await actualSnapshot(dir)
    assert.notEqual(added.workingSha256, before.workingSha256)
    await writeFile(join(dir, 'new.mjs'), 'export const value = 3\n')
    const edited = await actualSnapshot(dir)
    assert.notEqual(edited.workingSha256, added.workingSha256)
    assert.equal(edited.indexSha256, before.indexSha256)
    await writeFile(join(dir, 'ignored.cache'), 'not a repository input\n')
    assert.equal((await actualSnapshot(dir)).workingSha256, edited.workingSha256)
  })
})

test('actual source snapshot detects working executable mode changes', async () => {
  await fixture(async dir => {
    const before = await actualSnapshot(dir)
    await chmod(join(dir, 'tracked.mjs'), 0o755)
    const after = await actualSnapshot(dir)
    assert.notEqual(after.workingSha256, before.workingSha256)
    assert.equal(after.indexSha256, before.indexSha256)
  })
})
