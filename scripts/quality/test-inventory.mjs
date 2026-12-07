import { readdirSync } from 'node:fs'
import { resolve, relative, sep } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const testPath = (path) => /^tests\/(?!fixtures\/|support\/)(?:[^/]+\/)*[^/]+\.test\.mjs$/.test(path) && !path.split('/').includes('..')

export function discoverTests(root) {
  const found = []
  function visit(dir) {
    for (const item of readdirSync(resolve(root, dir), { withFileTypes: true })) {
      const path = `${dir}/${item.name}`
      if (item.isSymbolicLink()) throw new Error(`Symlink in test tree: ${path}`)
      if (item.isDirectory()) {
        if (path !== 'tests/fixtures' && path !== 'tests/support') visit(path)
      } else if (item.isFile() && testPath(path)) found.push(path)
    }
  }
  visit('tests')
  found.sort()
  if (!found.length) throw new Error('No tests discovered')
  return found
}

const ownerFolders = new Set([
  'domain/battle', 'domain/battle/speed', 'domain/champions', 'domain/party', 'domain/samples',
  'features/damage', 'features/dex', 'features/feedback', 'features/party', 'features/samples',
  'features/single', 'features/speedline', 'shared/search', 'shared/display',
  'app/routing', 'app/persistence', 'quality/architecture', 'quality/tooling', 'quality/styles'
])

export function validateTestPlacement(files) {
  for (const file of files) {
    const owner = file.slice('tests/'.length, file.lastIndexOf('/'))
    if (!testPath(file) || !ownerFolders.has(owner)) {
      throw new Error(`Invalid test placement: ${file}; put under tests/{domain,features,shared,app,quality}/.../owner`)
    }
  }
  return true
}

export function validateInventory(files, entries, { allowNew = false } = {}) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('Empty inventory')
  const ids = new Set(), paths = new Set(), discovered = new Set(files)
  if (discovered.size !== files.length) throw new Error('Duplicate discovered path')
  for (const row of entries) {
    if (typeof row.id !== 'string' || !row.id || ids.has(row.id)) throw new Error(`Duplicate or invalid stable ID: ${row.id}`)
    if (typeof row.path !== 'string' || !testPath(row.path) || paths.has(row.path)) throw new Error(`Duplicate or invalid test path: ${row.path}`)
    if (!Array.isArray(row.titles) || !row.titles.length || row.titles.some(t => typeof t.name !== 'string' || !t.name || !Number.isInteger(t.nesting) || t.nesting < 0)) throw new Error(`Invalid titles: ${row.path}`)
    ids.add(row.id); paths.add(row.path)
    if (!discovered.has(row.path)) throw new Error(`Missing inventoried test file: ${row.path}`)
  }
  if (!allowNew) for (const path of files) if (!paths.has(path)) throw new Error(`Unexpected test file: ${path}`)
  return true
}

export function validateEvents(events, entries, { allowNew = false, root = process.cwd() } = {}) {
  const rows = new Map(entries.map(row => [row.path, row]))
  const counter = (records) => {
    const map = new Map()
    for (const [path, name, nesting] of records) {
      const key = JSON.stringify([path, name, nesting]); map.set(key, (map.get(key) || 0) + 1)
    }
    return map
  }
  const tuple = (event) => {
    const { file, name, nesting } = event.data || {}
    if (typeof file !== 'string' || typeof name !== 'string' || !Number.isInteger(nesting)) throw new Error(`Invalid test event ${event.type}`)
    const path = relative(root, resolve(file)).split(sep).join('/')
    if (!testPath(path)) throw new Error(`Invalid test event path: ${file}`)
    if (!rows.has(path) && !allowNew) throw new Error(`Unexpected executed test path: ${path}`)
    return [path, name, nesting]
  }
  const starts = [], passes = [], summaries = []
  for (const event of events) {
    if (event.type === 'test:start') starts.push(tuple(event))
    if (event.type === 'test:pass') passes.push(tuple(event))
    if (['test:fail', 'test:skip', 'test:todo', 'test:cancel'].includes(event.type)) throw new Error(`Nonpassing test event: ${event.type}: ${event.data?.name}`)
    if (event.type === 'test:summary' && !event.data?.file) summaries.push(event.data)
    if (['test:stderr', 'test:diagnostic'].includes(event.type) && /ENOSPC/.test(event.data?.message || '')) throw new Error('ENOSPC resource diagnostic')
    if (event.type === 'test:stderr' && /WebSocket server error: Port 24678 is already in use/.test(event.data?.message || '')) throw new Error('SSR HMR port collision: 24678')
    if (['test:stderr', 'test:diagnostic'].includes(event.type)) {
      const message = stripVTControlCharacters(event.data?.message || '')
      if (/Failed to run dependency scan|\[plugin vite:dep-scan\]/i.test(message)) {
        throw new Error('Vite dependency scan diagnostic: SSR-only fixtures must disable the client dependency optimizer')
      }
    }
  }
  if (summaries.length !== 1) throw new Error(`Expected one global summary, got ${summaries.length}`)
  const { success, counts } = summaries[0]
  if (!success || !counts || counts.tests !== starts.length || counts.passed !== passes.length || counts.failed || counts.skipped || counts.todo || counts.cancelled || starts.length !== passes.length) throw new Error('Failed or inconsistent test summary')
  const started = counter(starts), passed = counter(passes)
  for (const [key, count] of started) if (passed.get(key) !== count) throw new Error(`Start/pass mismatch: ${key}`)
  const baseline = counter(entries.flatMap(row => row.titles.map(t => [row.path, t.name, t.nesting])))
  for (const [key, count] of baseline) if ((started.get(key) || 0) < count) throw new Error(`Missing title or multiplicity: ${key}`)
  if (!allowNew) for (const [key, count] of started) if ((baseline.get(key) || 0) !== count) throw new Error(`Unexpected title or multiplicity: ${key}`)
  return { passed: passes.length, titles: starts }
}
