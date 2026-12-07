import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const runner = pathToFileURL(new URL('../../../scripts/quality/test-runner.mjs', import.meta.url).pathname).href
const inventory = pathToFileURL(new URL('../../../scripts/quality/test-inventory.mjs', import.meta.url).pathname).href

async function exercise(hung, { runnerUrl = runner } = {}) {
  const root = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'runner-deadline-'))
  const tests = join(root, 'tests/quality/tooling')
  mkdirSync(tests, { recursive: true })
  const first = join(tests, 'first.test.mjs')
  const second = join(tests, 'second.test.mjs')
  const firstPid = join(root, 'first.pid')
  const secondPid = join(root, 'second.pid')
  writeFileSync(first, `import test from 'node:test'\nimport { watch, writeFileSync } from 'node:fs'\ntest('first case', async () => { writeFileSync(${JSON.stringify(firstPid)}, String(process.pid)); ${hung === 'pending' ? `const watcher = watch(${JSON.stringify(first)}, () => {}); try { await new Promise(() => {}) } finally { watcher.close() }` : hung === 'passed-watcher' ? `watch(${JSON.stringify(first)}, () => {})` : ''} })\n`)
  writeFileSync(second, `import test from 'node:test'\nimport { writeFileSync } from 'node:fs'\ntest('second case', () => { writeFileSync(${JSON.stringify(secondPid)}, String(process.pid)) })\n`)
  const program = join(root, 'probe.mjs')
  writeFileSync(program, `import { collectTests } from ${JSON.stringify(runnerUrl)}\nimport { validateEvents } from ${JSON.stringify(inventory)}\nconst root = ${JSON.stringify(root)}\nconst files = ${JSON.stringify([first, second])}\nconst entries = [{id:'first',path:'tests/quality/tooling/first.test.mjs',titles:[{name:'first case',nesting:0}]},{id:'second',path:'tests/quality/tooling/second.test.mjs',titles:[{name:'second case',nesting:0}]}]\nconst events = await collectTests(files, 2500)\nlet validation\ntry { validation = {passed:validateEvents(events,entries,{root}).passed} } catch (error) { validation = {error:error.message} }\nconsole.log(JSON.stringify({events:events.filter(e=>['test:pass','test:fail','test:cancel'].includes(e.type)).map(e=>({type:e.type,name:e.data.name,file:e.data.file,message:e.data.details?.error?.message, errorName:e.data.details?.error?.name, errorCode:e.data.details?.error?.code, failureType:e.data.details?.error?.failureType})), lifecycle:events.filter(e=>['test:dequeue','test:complete'].includes(e.type)).map(e=>({type:e.type,name:e.data.name,file:e.data.file,nesting:e.data.nesting})), summary:events.filter(e=>e.type==='test:summary'&&!e.data.file).map(e=>e.data),validation, pid:process.pid}))\n`)
  try {
    const result = await new Promise((resolve, reject) => {
      const env = { ...process.env }
      delete env.NODE_TEST_CONTEXT
      const child = spawn(process.execPath, [program], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env })
      let stdout = '', stderr = '', timedOut = false
      child.stdout.on('data', chunk => { stdout += chunk })
      child.stderr.on('data', chunk => { stderr += chunk })
      const watchdog = setTimeout(() => {
        timedOut = true
        try { process.kill(-child.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') reject(error) }
      }, 9000)
      child.on('error', reject)
      child.on('close', (code, signal) => {
        clearTimeout(watchdog)
        resolve({ code, signal, timedOut, stdout, stderr })
      })
    })
    assert.equal(result.timedOut, false, `collector exceeded external 9s watchdog: ${result.stderr}`)
    assert.equal(result.code, 0, result.stderr)
    const output = JSON.parse(result.stdout.trim())
    const pidA = Number(readFileSync(firstPid, 'utf8'))
    const pidB = Number(readFileSync(secondPid, 'utf8'))
    assert.notEqual(pidA, pidB)
    assert.notEqual(pidA, output.pid)
    assert.notEqual(pidB, output.pid)
    for (const pid of [pidA, pidB]) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    return { output, stderr: result.stderr, first, second }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('canonical collector bounds hung watcher and rejects its named failure', async () => {
  const { output, stderr, first, second } = await exercise('pending')
  assert.ok(output.events.some(e => e.type === 'test:pass' && e.file === second && e.name === 'second case'))
  assert.ok(output.events.some(e => e.type === 'test:fail' && e.file === first && e.failureType === 'testAborted' && e.errorName === 'AbortError' && e.message === 'This operation was aborted'), 'whole-run controller must abort the active file; native file timeout is not sufficient')
  assert.match(output.validation.error, /Nonpassing test event|Failed or inconsistent test summary/)
  assert.equal(output.summary.length, 1)
  assert.equal(output.summary[0].success, false)
  assert.match(stderr, /FAIL.*first\.test\.mjs/)
  assert.match(stderr, /Test run exceeded whole-run 2500ms budget/)
})

test('whole-run diagnostic retains a file whose case passes but child watcher remains alive', async () => {
  const { output, stderr, first, second } = await exercise('passed-watcher')
  assert.ok(output.lifecycle.some(e => e.type === 'test:complete' && e.file === first && e.name === 'first case' && e.nesting === 0))
  assert.ok(output.events.some(e => e.type === 'test:pass' && e.file === second && e.name === 'second case'))
  const diagnostic = stderr.match(/Test run exceeded whole-run 2500ms budget; active files: ([^\n]+)/)?.[1]
  assert.ok(diagnostic, stderr)
  assert.equal(diagnostic, first)
  assert.ok(!diagnostic.includes(second))
  assert.ok(output.events.some(e => e.type === 'test:fail' && e.file === first))
  assert.match(output.validation.error, /Nonpassing test event|Failed or inconsistent test summary/)
})

test('canonical collector accepts two process-isolated peers under its deadline', async () => {
  const { output } = await exercise(false)
  assert.equal(output.validation.passed, 2)
  assert.equal(output.events.filter(e => e.type === 'test:pass').length, 2)
  assert.equal(output.summary[0].success, true)
})
