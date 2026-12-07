import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectSource } from '../comment-policy.mjs'

const repositoryRoot = resolve(import.meta.dirname, '../../..')
const pinnedFixtures = new Map([
  ['tests/fixtures/champions-reviewed-scalars/champions-moves.ts', '7830b5386ef0aad255ec8d02f9f2d35c1b89a5ecbb44c7ecb000892127b55e19'],
  ['tests/fixtures/champions-reviewed-scalars/base-moves.ts', '8bf68a2f0032ca21fc1de78a5bbcfcf1c5a704991eea912c9c546ff193743837'],
])
const codeExtension = /\.(?:ts|tsx|js|mjs|py|css|html|yml|yaml|sh)$/
const noncodeExtension = /\.(?:json|md|svg|png|ttf|txt|toml|conf|in)$/
const governed = path => path.startsWith('src/') || path.startsWith('scripts/') || path.startsWith('tests/') || path.startsWith('feedback-relay/') || path.startsWith('.githooks/') || path.startsWith('.github/workflows/') || path === 'index.html' || path === 'docker-compose.yml' || path === 'vite.config.ts' || path === 'eslint.config.mjs'

export function scanOwnedFiles(root = repositoryRoot) {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root }).toString().split('\0').filter(Boolean)
  const errors = []
  let scanned = 0
  for (const path of files.sort()) {
    if (!governed(path)) continue
    try {
      if (pinnedFixtures.has(path)) {
        const sha = createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex')
        if (sha !== pinnedFixtures.get(path)) throw new Error('pinned fixture hash changed')
        continue
      }
      if (path.startsWith('tests/fixtures/') && codeExtension.test(path)) throw new Error('new code fixture requires individual review, not a blanket exemption')
      if (noncodeExtension.test(path) || path.startsWith('tests/fixtures/') && path.endsWith('/LICENSE')) continue
      if (!codeExtension.test(path) && !path.startsWith('.githooks/')) throw new Error('unsupported owned source extension; add a syntax-aware parser or explicitly classify noncode data')
      const text = readFileSync(resolve(root, path), 'utf8')
      scanned++
      for (const item of inspectSource({ path, text })) errors.push(`${path}:${item.line}:${item.column}: ${item.text.replaceAll('\n', '\\n')} — ${item.reason}`)
    } catch (error) { errors.push(`${path}: ${error.message}`) }
  }
  return { errors, scanned }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { errors, scanned } = scanOwnedFiles()
  for (const message of errors) console.error(message)
  if (errors.length) process.exitCode = 1
  else console.log(`Comment policy passed: ${scanned} owned code files`)
}
