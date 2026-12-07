import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'

const root = resolve(import.meta.dirname, '../../..')
const workflow = name => parse(readFileSync(join(root, '.github/workflows', name), 'utf8'))

test('CI and Pages provision pinned runtime before the same full gate and publish only verified dist', () => {
  for (const name of ['ci.yml', 'deploy-pages.yml']) {
    const data = workflow(name)
    const steps = Object.values(data.jobs)[0].steps
    const names = steps.map(step => step.name)
    const gate = names.indexOf('Verify all gates')
    assert.equal(steps.filter(step => step.run === 'npm run verify').length, 1)
    assert.ok(names.indexOf('Setup Node.js') < names.indexOf('Install dependencies'))
    assert.equal(steps.find(step => step.name === 'Setup Node.js').with['node-version-file'], '.nvmrc')
    assert.ok(names.indexOf('Install dependencies') < gate)
    assert.ok(names.indexOf('Setup Python') < names.indexOf('Provision Python quality tools'))
    assert.ok(names.indexOf('Provision Python quality tools') < gate)
    assert.ok(names.indexOf('Provision pinned Chrome for Testing') < gate)
    assert.match(steps.find(step => step.name === 'Provision Python quality tools').run, /python -m venv \.venv\n.*\.venv\/bin\/python -m pip install -r requirements-dev\.txt/)
    assert.match(steps.find(step => step.name === 'Provision pinned Chrome for Testing').run, /install_chrome\.py --github-env/)
    if (name === 'deploy-pages.yml') {
      assert.ok(gate < names.indexOf('Upload Pages artifact') && names.indexOf('Upload Pages artifact') < names.indexOf('Deploy to GitHub Pages'))
      assert.equal(steps.find(step => step.name === 'Upload Pages artifact').with.path, './dist')
      assert.equal(steps[gate].env.VITE_FEEDBACK_ENDPOINT, '${{ vars.FEEDBACK_ENDPOINT }}')
    }
  }
})

function fixture(action) {
  const dir = mkdtempSync(join(tmpdir(), 'quality-hook-test-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  try {
    git('init', '-q')
    mkdirSync(join(dir, '.githooks'))
    mkdirSync(join(dir, 'scripts/quality'), { recursive: true })
    copyFileSync(join(root, '.githooks/pre-commit'), join(dir, '.githooks/pre-commit'))
    copyFileSync(join(root, 'scripts/quality/pre-commit.mjs'), join(dir, 'scripts/quality/pre-commit.mjs'))
    const hook = join(dir, '.githooks/pre-commit')
    assert.ok(statSync(hook).mode & 0o111)
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ private: true, type: 'module', scripts: { verify: 'node check.mjs' } }))
    writeFileSync(join(dir, 'check.mjs'), 'if (process.env.FAIL_VERIFY === "1") process.exit(1)\n')
    writeFileSync(join(dir, 'value.txt'), 'original\n')
    git('add', '.')
    git('-c', 'user.name=Hook fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Fixture baseline')
    git('config', '--local', 'core.hooksPath', '.githooks')
    action({ dir, git })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('Chrome installer rejects wrong archive hash without publishing a cache candidate', () => {
  const home = mkdtempSync(join(tmpdir(), 'quality-chrome-bad-'))
  try {
    const archive = join(home, 'wrong.zip')
    writeFileSync(archive, 'not the pinned archive')
    const run = spawnSync('python3', [join(root, 'scripts/quality/install_chrome.py'), '--archive', archive], { env: { ...process.env, HOME: home }, encoding: 'utf8' })
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, /archive size or SHA256 mismatch/)
    assert.equal(readFileSync(archive, 'utf8'), 'not the pinned archive')
    assert.equal(statSync(join(home, '.cache/pca-quality/chrome')).isDirectory(), true)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('real executable hook accepts staged source and rejects verify failure', () => {
  fixture(({ dir, git }) => {
    writeFileSync(join(dir, 'value.txt'), 'staged\n')
    git('add', 'value.txt')
    assert.equal(spawnSync('git', ['-c', 'user.name=Hook fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Allowed'], { cwd: dir }).status, 0)
    writeFileSync(join(dir, 'value.txt'), 'next\n')
    git('add', 'value.txt')
    assert.notEqual(spawnSync('git', ['-c', 'user.name=Hook fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Rejected'], { cwd: dir, env: { ...process.env, FAIL_VERIFY: '1' } }).status, 0)
    assert.equal(git('show', 'HEAD:value.txt').toString(), 'staged\n')
  })
})

test('hook compares large staged blobs without a subprocess output limit', () => {
  fixture(({ dir, git }) => {
    writeFileSync(join(dir, 'large.bin'), Buffer.alloc(2 * 1024 * 1024, 'a'))
    git('add', 'large.bin')
    const run = spawnSync(join(dir, '.githooks/pre-commit'), [], { cwd: dir, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
  })
})

test('hook rejects index mutation during a passing verifier', () => {
  fixture(({ dir, git }) => {
    writeFileSync(join(dir, 'value.txt'), 'staged\n')
    git('add', 'value.txt')
    writeFileSync(join(dir, 'check.mjs'), 'import { execFileSync } from "node:child_process"\nimport { writeFileSync } from "node:fs"\nwriteFileSync("value.txt", "changed in gate\\n")\nexecFileSync("git", ["add", "value.txt"])\n')
    git('add', 'check.mjs')
    const run = spawnSync(join(dir, '.githooks/pre-commit'), [], { cwd: dir, encoding: 'utf8' })
    assert.notEqual(run.status, 0)
    assert.match(run.stderr, /index changed during verification/)
    assert.equal(git('show', 'HEAD:value.txt').toString(), 'original\n')
  })
})

test('hook refuses unstaged bytes, executable drift, and untracked inputs', () => {
  fixture(({ dir, git }) => {
    const attempt = () => spawnSync(join(dir, '.githooks/pre-commit'), [], { cwd: dir, encoding: 'utf8' })
    writeFileSync(join(dir, 'value.txt'), 'staged\n')
    git('add', 'value.txt')
    writeFileSync(join(dir, 'value.txt'), 'unstaged\n')
    assert.match(attempt().stderr, /unstaged bytes/)
    writeFileSync(join(dir, 'value.txt'), 'staged\n')
    writeFileSync(join(dir, 'unknown.txt'), 'unknown\n')
    assert.match(attempt().stderr, /untracked verification inputs/)
    rmSync(join(dir, 'unknown.txt'))
    const file = join(dir, 'value.txt')
    const mode = statSync(file).mode
    execFileSync('chmod', ['+x', file])
    assert.match(attempt().stderr, /executable mode/)
    execFileSync('chmod', [String(mode & 0o777), file])
  })
})
