import { readFileSync } from 'node:fs'
import postcss from 'postcss'


export function appCssRules() {
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8')
  const result = postcss.root()
  for (const [, specifier] of main.matchAll(/^import ['"](\.[^'"]+\.css)['"]$/gm)) {
    const url = new URL(`../src/${specifier.replace(/^\.\//, '')}`, import.meta.url)
    const file = postcss.parse(readFileSync(url, 'utf8'), { from: url.pathname })
    for (const node of [...file.nodes]) result.append(node)
  }
  return result
}
