import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import postcss from 'postcss'
import { Window } from 'happy-dom'
import { routeGroups } from '../../../src/app/navigation.ts'

const read = path => { const url = new URL(path, import.meta.url); return existsSync(url) ? readFileSync(url, 'utf8') : '' }
const root = postcss.parse(read('../../../src/styles.css'))
const tokens = postcss.parse(read('../../../src/styles/tokens.css'))
const header = postcss.parse(read('../../../src/app/header.css'))
const app = read('../../../src/App.tsx')
const main = read('../../../src/main.tsx')
const rules = (sheet, predicate) => { const found = []; sheet.walkRules(rule => { if (predicate(rule)) found.push(rule) }); return found }
const headerSelector = selector => /(^|[^\w-])(?:header\b|\.header-[\w-]+|\.language-menu(?:-wrap|-item)?\b|\.settings-(?:menu(?:-wrap|-section|-title)?|action-item)\b|\.icon-button\b)/.test(selector.replaceAll(':not(.header-primary-tab)', ''))

test('tokens are the sole root and local fallback font policy and load before application CSS', () => {
  assert.equal(rules(tokens, rule => rule.selector === ':root').length, 1)
  assert.equal(rules(root, rule => rule.selector === ':root').length, 0)
  assert.equal(tokens.nodes.filter(node => node.type === 'atrule' && node.name === 'font-face').length, 1)
  assert.equal(root.nodes.filter(node => node.type === 'atrule' && node.name === 'font-face').length, 0)
  const imports = [...main.matchAll(/^import ['"]([^'"]+\.css)['"]$/gm)].map(match => match[1])
  assert.deepEqual(imports.slice(0, 4), ['pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css', './styles/tokens.css', './styles.css', './app/header.css'])
  assert.match(tokens.toString(), /'Pretendard Variable', Pretendard, system-ui/)
})

test('the header owner holds navigation and utility selectors with no old root definitions', () => {
  assert.equal(rules(root, rule => headerSelector(rule.selector)).length, 0)
  for (const selector of ['.header-primary-tab', '.header-primary-tab.active', '.header-primary-tab:focus-visible', '.header-route-menu', '.icon-button', '.language-menu', '.settings-menu']) {
    assert.ok(rules(header, rule => rule.selectors.includes(selector)).length, selector)
  }
  assert.ok(!header.toString().includes('overflow-x: auto'))
})

test('header declarations have one owner per selector and conditional context', () => {
  const seen = new Set()
  header.walkRules(rule => {
    const context = []
    for (let node = rule.parent; node && node.type !== 'root'; node = node.parent) {
      if (node.type === 'atrule') context.unshift(`@${node.name} ${node.params}`)
    }
    for (const selector of rule.selectors) {
      for (const decl of rule.nodes.filter(node => node.type === 'decl')) {
        const key = JSON.stringify([context, selector, decl.prop])
        assert.equal(seen.has(key), false, `competing header declaration: ${key}`)
        seen.add(key)
      }
    }
  })
  const icon = rules(header, rule => rule.selector === '.icon-button')[0]
  assert.ok(icon)
  assert.equal(icon.nodes.some(node => node.type === 'decl' && ['border-color', 'background-color'].includes(node.prop)), false)
})

test('one native nav exposes all eight direct hrefs with no group descriptions or intermediate controls', () => {
  const start = app.indexOf('<nav id="primary-navigation"')
  const end = app.indexOf('</nav>', start)
  assert.ok(start >= 0 && end > start, 'the actual navigation bounds must exist in order')
  const nav = app.slice(start, end)
  assert.match(nav, /href="#\/"/)
  assert.match(nav, /routeGroups\.flatMap(?:<[^>]+>)?\(group => group\.links\)\.map\(link => <a/)
  assert.match(nav, /href=\{link\.href\}/)
  assert.match(nav, /aria-current=/)
  assert.equal(routeGroups.flatMap(group => group.links).length + 1, 8)
  assert.doesNotMatch(nav, /<button|<details|<summary|<span className="header-route-group-label"|preventDefault|onClick=/)
  assert.match(header.toString(), /grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/)
})

// Evaluate ordered anchor declarations with their specificity and active pseudo state.
const anchorStyle = (sheet, { card = false, visited = false, state = '' } = {}) => {
  const winners = new Map()
  let order = 0
  sheet.walkRules(rule => {
    for (const selector of rule.selectors) {
      if (!selector.startsWith('.app-shell main a')) continue
      const isCard = selector.includes('.home-route-card')
      if (isCard && !card) continue
      if (selector.includes(':visited') && !visited) continue
      const pseudo = selector.includes(':hover') ? 'hover' : selector.includes(':focus-visible') ? 'focus-visible' : ''
      if (pseudo && pseudo !== state) continue
      if (!selector.includes(':not(.header-primary-tab)') && !isCard) continue
      // :not itself adds no specificity; its argument (.header-primary-tab) does.
      const specificity = (selector.match(/\.[\w-]+/g) ?? []).length + (selector.match(/:(?:visited|hover|focus-visible)\b/g) ?? []).length
      for (const decl of rule.nodes.filter(node => node.type === 'decl')) {
        const previous = winners.get(decl.prop)
        if (!previous || specificity > previous.specificity || (specificity === previous.specificity && order > previous.order)) {
          winners.set(decl.prop, { value: decl.value, specificity, order })
        }
      }
      order++
    }
  })
  return Object.fromEntries([...winners].map(([prop, value]) => [prop, value.value]))
}

test('ordinary main links retain normal, visited, hover and focus feedback while home cards keep later exceptions', () => {
  for (const visited of [false, true]) {
    assert.equal(anchorStyle(root, { visited }).color, 'var(--link)')
    assert.equal(anchorStyle(root, { card: true, visited }).color, 'var(--control-text)')
  }
  for (const state of ['hover', 'focus-visible']) {
    assert.equal(anchorStyle(root, { state }).color, '#d9edff')
    assert.equal(anchorStyle(root, { state })['text-decoration'], 'underline')
    assert.equal(anchorStyle(root, { card: true, state }).color, '#fff')
    assert.equal(anchorStyle(root, { card: true, state })['text-decoration'], 'none')
  }
  const reordered = root.clone()
  const generic = rules(reordered, rule => rule.selector.startsWith('.app-shell main a:not(.header-primary-tab)'))[0]
  assert.ok(generic)
  generic.remove()
  reordered.append(generic)
  assert.notEqual(anchorStyle(reordered, { card: true }).color, 'var(--control-text)', 'moving generic link color after the card must break this contract')
  const missingState = root.clone()
  const hover = rules(missingState, rule => rule.selector.includes('a:hover:not(.header-primary-tab)'))[0]
  assert.ok(hover)
  hover.remove()
  assert.notEqual(anchorStyle(missingState, { state: 'hover' }).color, '#d9edff', 'removing feedback must break this contract')
})

test('mixed icon layout still applies to non-header shared actions and card buttons', () => {
  for (const selector of ['.action-button', '.pick-chip', '.sample-saved-actions button', '.party-preset-card-actions button']) {
    const match = rules(root, rule => rule.selector.includes(':has(> .ui-icon)') && rule.selector.includes(selector))
    assert.ok(match.length, `${selector} with direct icon must keep its layout`)
    const values = Object.fromEntries(match.flatMap(rule => rule.nodes.filter(node => node.type === 'decl').map(node => [node.prop, node.value])))
    assert.deepEqual(Object.fromEntries(['display', 'align-items', 'justify-content', 'gap'].map(prop => [prop, values[prop]])), {
      display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center', gap: '6px',
    })
  }
  for (const selector of ['.sample-saved-actions', '.party-preset-card-actions', '.creator-library-submit-row', '.sample-builder-action-card', '.sample-lab-build-link', '.dex-back-link', '.creator-library-back']) {
    assert.ok(rules(root, rule => rule.selector.endsWith('.ui-icon') && rule.selector.includes(selector) && rule.nodes.some(node => node.prop === 'vertical-align' && node.value === 'middle')).length, selector)
  }
  const markup = '<main class="app-shell"><div class="sample-saved-actions"><button class="action-button icon-action"><span class="ui-icon"></span>Save</button><button class="action-button plain-action">Save</button></div><div class="party-preset-card-actions"><button class="icon-preset"><span class="ui-icon"></span>Apply</button></div><button class="pick-chip icon-pick"><span class="ui-icon"></span>Pick</button></main>'
  const mounted = sheet => {
    const window = new Window()
    window.document.head.innerHTML = `<style>${tokens.toString()}\n${sheet.toString()}\n${header.toString()}</style>`
    window.document.body.innerHTML = markup
    const style = selector => {
      const computed = window.getComputedStyle(window.document.querySelector(selector))
      return [computed.display, computed.alignItems, computed.justifyContent, computed.gap]
    }
    const result = { action: style('.icon-action'), plain: style('.plain-action'), pick: style('.icon-pick') }
    window.close()
    return result
  }
  const actual = mounted(root)
  // happy-dom does not match a descendant combinator inside :is(...); assert
  // those grouped card-button arms from the parsed CSS above instead.
  for (const key of ['action', 'pick']) assert.deepEqual(actual[key], ['inline-flex', 'center', 'center', '6px'], key)
  assert.notDeepEqual(actual.plain, actual.action, 'the direct-icon selector must not style an iconless action')
  const missingIconRule = root.clone()
  missingIconRule.walkRules(rule => { if (rule.selector.includes(':has(> .ui-icon)')) rule.remove() })
  assert.notDeepEqual(mounted(missingIconRule).action, actual.action, 'deleting the direct-icon rule must change computed layout')
})
