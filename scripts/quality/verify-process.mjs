import { spawn } from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, resolve, isAbsolute } from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as pause } from 'node:timers/promises'

export async function validateArtifactDirectory(directory, repository) {
  if (!directory || !isAbsolute(directory)) throw Error('absolute artifact directory required')
  const target = resolve(directory), root = await realpath(repository)
  if (target === root || target.startsWith(`${root}/`)) throw Error('artifact directory must be outside repository')
  try { await lstat(target); throw Error('artifact directory must not already exist') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const parent = await realpath(dirname(target))
  if (parent === root || parent.startsWith(`${root}/`)) throw Error('artifact parent must be outside repository')
  return target
}

async function within(promise, milliseconds) {
  let timer
  try { return await Promise.race([promise, new Promise(done => { timer = setTimeout(() => done(null), milliseconds) })]) }
  finally { clearTimeout(timer) }
}

async function groupGone(pid, milliseconds) {
  const deadline = performance.now() + milliseconds
  while (pid) {
    try { process.kill(-pid, 0) } catch (error) { if (error.code === 'ESRCH') return true; throw error }
    if (performance.now() >= deadline) return false
    await pause(20)
  }
  return true
}

export async function runOwned(command, { cwd, env, timeoutMs, graceMs = 3000, stdout, stderr }) {
  const start = performance.now()
  let out, err, child
  try {
    out = openSync(stdout, 'wx', 0o600)
    err = openSync(stderr, 'wx', 0o600)
    child = spawn(command[0], command.slice(1), { cwd, env, detached: true, stdio: ['ignore', out, err] })
    const exit = new Promise(done => {
      child.once('error', error => done({ code: null, signal: null, error: error.message }))
      child.once('exit', (code, signal) => done({ code, signal }))
    })
    let timedOut = false
    let interrupted = false
    let interrupt
    const interruption = new Promise(done => { interrupt = done })
    const terminate = signal => { if (child.pid) { try { process.kill(-child.pid, signal) } catch (error) { if (error.code !== 'ESRCH') throw error } } }
    const onSignal = () => { interrupted = true; terminate('SIGTERM'); interrupt(null) }
    process.once('SIGINT', onSignal); process.once('SIGTERM', onSignal)
    try {
      const first = await within(Promise.race([exit, interruption]), timeoutMs)
      if (!first) { timedOut = !interrupted; terminate('SIGTERM') }
      const result = first || await within(exit, graceMs)
      if (!result) terminate('SIGKILL')
      const final = result || await exit
      let cleanupComplete = await groupGone(child.pid, graceMs)
      const leaked = !cleanupComplete && !timedOut && !interrupted
      if (!cleanupComplete) { terminate('SIGTERM'); cleanupComplete = await groupGone(child.pid, graceMs) }
      if (!cleanupComplete) { terminate('SIGKILL'); cleanupComplete = await groupGone(child.pid, graceMs) }
      return { command, ...final, cleanupComplete, status: !cleanupComplete || leaked ? 'cleanup-failed' : timedOut ? 'timeout' : interrupted ? 'interrupted' : final.error ? 'spawn-error' : final.signal ? 'signal' : final.code === 0 ? 'passed' : 'failed', durationMs: Math.round(performance.now() - start) }
    } finally { process.removeListener('SIGINT', onSignal); process.removeListener('SIGTERM', onSignal) }
  } finally {
    if (out !== undefined) closeSync(out)
    if (err !== undefined) closeSync(err)
  }
}
