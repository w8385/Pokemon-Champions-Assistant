import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { discoverScripts, validateScriptPlacement } from '../../../scripts/quality/script-placement.mjs'

test('actual scripts are assigned to explicit executable roles', () => {
  assert.doesNotThrow(() => validateScriptPlacement(discoverScripts(resolve(import.meta.dirname, '../../..'))))
})

test('script placement rejects executable scripts at root with actionable role advice', () => {
  assert.throws(() => validateScriptPlacement(['scripts/check-new.mjs']), /scripts\/quality\/checks/)
  assert.throws(() => validateScriptPlacement(['scripts/new.py']), /scripts\/generators/)
})

test('script placement rejects unknown role and check executables outside quality checks', () => {
  assert.throws(() => validateScriptPlacement(['scripts/misc/foo.mjs']), /scripts\/\{generators,quality,media\/assets,maintenance\}/)
  assert.throws(() => validateScriptPlacement(['scripts/quality/check-new.mjs']), /scripts\/quality\/checks/)
  assert.throws(() => validateScriptPlacement(['scripts/generators/check-new.mjs']), /scripts\/quality\/checks/)
  assert.throws(() => validateScriptPlacement(['scripts/quality/checks/foo.mjs']), /scripts\/quality\/checks\/check-/)
})

test('normal runner enforces script placement before executing tests', () => {
  const runner = readFileSync(new URL('../../../scripts/quality/run-tests.mjs', import.meta.url), 'utf8')
  assert.match(runner, /validateScriptPlacement\(discoverScripts\(root\)\)/)
})

test('script placement permits retained manifest, library and quality helper', () => {
  assert.equal(validateScriptPlacement(['scripts/dex_game_primary_key_map.json', 'scripts/lib/atomic-output.mjs', 'scripts/quality/sample-one-to-one-policy.mjs']), true)
})

test('script discovery ignores non-script build artifacts but retains fail-closed script roles and symlinks', () => {
  const root = mkdtempSync(resolve(process.env.TMPDIR || tmpdir(), 'script-placement-'))
  try {
    mkdirSync(resolve(root, 'scripts/generators/__pycache__'), { recursive: true })
    writeFileSync(resolve(root, 'scripts/generators/README.md'), 'notes')
    writeFileSync(resolve(root, 'scripts/generators/__pycache__/x.cpython.pyc'), 'cached')
    assert.deepEqual(discoverScripts(root), [])
    assert.equal(validateScriptPlacement(discoverScripts(root)), true)
    writeFileSync(resolve(root, 'scripts/root.check.mjs'), '')
    assert.throws(() => validateScriptPlacement(discoverScripts(root)), /Root executable script/)
    rmSync(resolve(root, 'scripts/root.check.mjs'))
    writeFileSync(resolve(root, 'scripts/generators/__pycache__/unknownrole.mjs'), '')
    assert.throws(() => validateScriptPlacement(discoverScripts(root)), /Unknown script role/)
    rmSync(resolve(root, 'scripts/generators/__pycache__/unknownrole.mjs'))
    symlinkSync('README.md', resolve(root, 'scripts/generators/link.txt'))
    assert.throws(() => discoverScripts(root), /Symlink in scripts tree/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('double battle verifier remains executable for direct invocation', () => {
  const path = new URL('../../../scripts/quality/checks/verify-double-battle.sh', import.meta.url)
  assert.ok(statSync(path).mode & 0o111, 'verify-double-battle.sh must have executable mode')
})
