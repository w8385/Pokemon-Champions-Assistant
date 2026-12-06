import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '../../..')
const venv = resolve(root, '.venv/bin/python')
const python = process.env.PYTHON || (existsSync(venv) ? venv : 'python3')
const options = { cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }

test('Python standard-library cleanup regressions run without skips', () => {
  const version = spawnSync(python, ['-B', '-c', 'import sys; print(".".join(map(str, sys.version_info[:3])))'], options)
  assert.equal(version.status, 0, `Python ${python} unavailable: ${version.error || version.stderr}`)
  const selectedVersion = version.stdout.trim()
  assert.ok(Number(selectedVersion.split('.')[0]) > 3 || (Number(selectedVersion.split('.')[0]) === 3 && Number(selectedVersion.split('.')[1]) >= 11), `Python >=3.11 required: ${python} ${selectedVersion}`)
  const result = spawnSync(python, ['-B', '-m', 'unittest', 'discover', '-s', 'tests/quality/tooling', '-p', 'test_python_cleanup.py', '-v'], options)
  const output = result.stdout + result.stderr
  assert.equal(result.status, 0, `Python ${python} ${selectedVersion}: ${result.error || output}`)
  assert.match(output, /Ran [1-9]\d* tests/)
  assert.match(output, /\nOK\s*$/)
  assert.doesNotMatch(output, /skipped|expected failure|unexpected success/i)
  console.log(`Python ${python} ${selectedVersion}: ${output.match(/Ran \d+ tests/)[0]}, no skips`)
})
