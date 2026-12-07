import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

export function discoverScripts(root) {
  const files = []
  function visit(dir) {
    for (const entry of readdirSync(resolve(root, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`
      if (entry.isSymbolicLink()) throw new Error(`Symlink in scripts tree: ${file}`)
      if (entry.isDirectory()) visit(file)
      else if (entry.isFile() && /\.(?:mjs|py|sh)$/.test(entry.name)) files.push(file)
    }
  }
  visit('scripts')
  return files.sort()
}

export function validateScriptPlacement(files) {
  const roles = 'scripts/{generators,quality,media/assets,maintenance}/...'
  for (const file of files) {
    if (file === 'scripts/dex_game_primary_key_map.json' || file === 'scripts/lib/atomic-output.mjs') continue
    if (!/^scripts\/.+\.(?:mjs|py|sh)$/.test(file) || file.includes('..')) throw new Error(`Unknown script placement: ${file}; move to ${roles}`)
    if (/^scripts\/[^/]+$/.test(file)) {
      const advice = file.endsWith('.py') ? 'scripts/generators/' : file.includes('/check-') ? 'scripts/quality/checks/' : roles
      throw new Error(`Root executable script: ${file}; move to ${advice}`)
    }
    if (/(?:^|\/)check-[^/]+\.(?:mjs|py|sh)$/.test(file) && !file.startsWith('scripts/quality/checks/')) {
      throw new Error(`Check executable: ${file}; move to scripts/quality/checks/`)
    }
    if (file.startsWith('scripts/quality/checks/') && !/^scripts\/quality\/checks\/check-[^/]+\.(?:mjs|py)$/.test(file)
      && file !== 'scripts/quality/checks/verify-double-battle.sh') {
      throw new Error(`Unknown check entrypoint: ${file}; put check-*.mjs or check-*.py in scripts/quality/checks/check-...`)
    }
    if (!(/^(?:scripts\/generators|scripts\/maintenance|scripts\/media\/assets|scripts\/quality\/checks)\/[^/]+\.(?:mjs|py|sh)$/.test(file)
      || /^scripts\/quality\/[^/]+\.mjs$/.test(file)
      || file === 'scripts/quality/install_chrome.py')) {
      throw new Error(`Unknown script role: ${file}; move to ${roles}`)
    }
  }
  return true
}
