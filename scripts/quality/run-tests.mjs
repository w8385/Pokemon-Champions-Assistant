import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { discoverTests, validateTestPlacement, validateInventory, validateEvents } from './test-inventory.mjs'
import { discoverScripts, validateScriptPlacement } from './script-placement.mjs'
import { collectTests } from './test-runner.mjs'

const root = resolve(import.meta.dirname, '../..')
process.chdir(root)
const update = process.argv.slice(2).join(' ') === '--update-inventory'
if (process.argv.length > 3 || (process.argv.length === 3 && !update)) throw new Error('Usage: node scripts/quality/run-tests.mjs [--update-inventory]')
const inventoryPath = resolve(root, 'tests/fixtures/test-inventory.json')
const entries = JSON.parse(readFileSync(inventoryPath, 'utf8')).files
const files = discoverTests(root)
validateScriptPlacement(discoverScripts(root))
validateTestPlacement(files)
validateInventory(files, entries, { allowNew: update })
const events = await collectTests(files.map(path => resolve(root, path)))
const result = validateEvents(events, entries, { allowNew: update, root })
if (update) {
  const byPath = new Map(entries.map(row => [row.path, row]))
  for (const path of files) if (!byPath.has(path)) byPath.set(path, { id: path, path, titles: [] })
  for (const row of byPath.values()) row.titles = result.titles.filter(([path]) => path === row.path).map(([, name, nesting]) => ({ name, nesting }))
  writeFileSync(inventoryPath, `${JSON.stringify({ schema: 1, files: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path, 'en')) }, null, 2)}\n`)
  console.log(`Inventory explicitly updated: ${inventoryPath}`)
}
console.log(`Verified ${result.passed} passing cases across ${files.length} test files; original inventory titles retained.`)
