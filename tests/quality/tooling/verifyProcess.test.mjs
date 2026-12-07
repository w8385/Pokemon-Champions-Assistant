import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile, mkdir, symlink, copyFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const helperUrl = new URL('../../../scripts/quality/verify-process.mjs', import.meta.url).href
import { runOwned, validateArtifactDirectory } from '../../../scripts/quality/verify-process.mjs'

test('owned process deadline reaps actual child and grandchild', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'verify-process-test-'))
  try {
    const script = join(dir, 'child.mjs')
    await writeFile(script, `import {spawn} from 'node:child_process'; import {writeFileSync} from 'node:fs'; const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); writeFileSync(process.argv[2], String(c.pid)); setInterval(()=>{},1000)`)
    const result = await runOwned([process.execPath, script, join(dir, 'grandchild.pid')], { cwd: dir, env: process.env, timeoutMs: 900, graceMs: 300, stdout: join(dir, 'out'), stderr: join(dir, 'err') })
    assert.equal(result.status, 'timeout')
    assert.equal(result.cleanupComplete, true)
    const grandchild = Number(await readFile(join(dir, 'grandchild.pid'), 'utf8'))
    assert.throws(() => process.kill(grandchild, 0), { code: 'ESRCH' })
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('artifact directory rejects preset and symlinked repository parents', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'verify-path-test-'))
  try {
    await assert.rejects(validateArtifactDirectory(dir, dir), /outside repository|must not already exist/)
    await assert.rejects(validateArtifactDirectory(join(dir, 'inside'), dir), /outside repository/)
    await assert.rejects(validateArtifactDirectory('relative-artifact', dir), /absolute/)
    const repository = join(dir, 'repo')
    await mkdir(repository)
    await symlink(repository, join(dir, 'alias'), 'dir')
    await assert.rejects(validateArtifactDirectory(join(dir, 'alias', 'new'), repository), /outside repository/)
    await mkdir(join(dir, 'preset'))
    await assert.rejects(validateArtifactDirectory(join(dir, 'preset'), repository), /must not already exist/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('completed owned process releases its actual deadline timer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'verify-timer-test-'))
  try {
    const script = `import {runOwned} from ${JSON.stringify(helperUrl)}; const result=await runOwned([process.execPath,'-e',''],${JSON.stringify({ cwd: dir, timeoutMs: 60000, stdout: join(dir, 'out'), stderr: join(dir, 'err') })}); console.log(JSON.stringify(result))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 3000 })
    assert.equal(result.status, 0, result.error?.message || result.stderr)
    assert.equal(JSON.parse(result.stdout).status, 'passed')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('interrupted owned process escalates without waiting for its stage deadline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'verify-interrupt-test-'))
  const pidFile = join(dir, 'pid')
  try {
    const child = join(dir, 'ignore-term.mjs')
    await writeFile(child, `import {writeFileSync} from 'node:fs'; process.on('SIGTERM',()=>{}); writeFileSync(process.argv[2],String(process.pid)); process.kill(process.ppid,'SIGTERM'); setInterval(()=>{},1000)`)
    const script = `import {runOwned} from ${JSON.stringify(helperUrl)}; const result=await runOwned([process.execPath,${JSON.stringify(child)},${JSON.stringify(pidFile)}],${JSON.stringify({ cwd: dir, timeoutMs: 60000, graceMs: 100, stdout: join(dir, 'out'), stderr: join(dir, 'err') })}); console.log(JSON.stringify(result))`
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 3000 })
    assert.equal(result.status, 0, result.error?.message || result.stderr)
    const observed = JSON.parse(result.stdout)
    assert.equal(observed.status, 'interrupted')
    assert.equal(observed.signal, 'SIGKILL')
    const pid = Number(await readFile(pidFile, 'utf8'))
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
  } finally {
    const pid = await readFile(pidFile, 'utf8').then(Number, () => null)
    if (pid) { try { process.kill(-pid, 'SIGKILL') } catch (error) { assert.equal(error.code, 'ESRCH') } }
    await rm(dir, { recursive: true, force: true })
  }
})

test('default artifact allocation rejects repository-backed temporary storage before writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'verify-default-path-test-'))
  try {
    const target = join(dir, 'scripts', 'quality')
    await mkdir(target, { recursive: true })
    for (const file of ['verify.mjs', 'verify-process.mjs', 'native-ui-gate.mjs', 'chrome-pin.json']) await copyFile(new URL(`../../../scripts/quality/${file}`, import.meta.url), join(target, file))
    const before = await readdir(dir)
    const result = spawnSync(process.execPath, [join(target, 'verify.mjs')], { env: { ...process.env, VERIFY_ARTIFACT_DIR: '', HOME: dir, TMPDIR: dir }, encoding: 'utf8', timeout: 3000 })
    assert.notEqual(result.status, 0)
    assert.deepEqual(await readdir(dir), before)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
