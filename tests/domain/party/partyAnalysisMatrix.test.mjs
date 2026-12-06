import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createSsrServer } from '../../support/ssrServer.mjs'
import { analyzePartyMatchups } from '../../../src/domain/party/partyAnalysis.ts'
import { normalizedTypeChart as chart } from '../../../src/domain/battle/typeEffectiveness.ts'
import { resolveAbilityAdjustedMoveMeta } from '../../../src/domain/battle/moveEffects.ts'

const source = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const partyViewSource = readFileSync(new URL('../../../src/features/party/PartyView.tsx', import.meta.url), 'utf8')
const member = (key, slot, types, ability = '', moves = []) => ({ key, name: key, slot, types, ability, moves })
const move = (name, type, category = 'special') => ({ name, type, category })
const members = [member('rotom', 0, ['electric', 'ghost'], 'levitate', [move('10만볼트', 'electric')]), member('dragon', 2, ['dragon', 'flying'], '', [move('프리즈드라이', 'ice')]), member('dragon', 5, ['dragon', 'flying'], '', [move('파멸의빛', 'fairy')])]
const analyze = entries => analyzePartyMatchups(entries, chart)
const row = (analysis, type, kind) => analysis[kind].find(entry => entry.type === type)

test('pure matchup cells preserve actual slots, abilities, dual types and best verified attacks', () => {
  const analysis = analyze(members)
  assert.equal(analysis.defense.length, 18)
  assert.equal(row(analysis, 'ground', 'defense').members[0].multiplier, 0)
  assert.equal(row(analysis, 'ground', 'defense').members[0].abilityImmune, true)
  assert.equal(row(analysis, 'ice', 'defense').members[1].multiplier, 4)
  assert.deepEqual(row(analysis, 'water', 'offense').cells.map(cell => [cell.slot, cell.multiplier]), [[0, 2], [2, 2], [5, 1]])
  assert.equal(row(analysis, 'water', 'offense').cells[1].moves[0], '프리즈드라이')
  assert.equal(row(analysis, 'dragon', 'offense').cells[2].multiplier, 2)
  assert.equal(row(analysis, 'water', 'offense').count, 2)
  assert.equal(row(analysis, 'dragon', 'offense').count, 2)
  const noMoves = analyze([member('blank', 4, ['water'])])
  assert.equal(row(noMoves, 'water', 'offense').cells[0].multiplier, null)
  assert.equal(row(noMoves, 'water', 'offense').count, 0)
  const unknown = analyze([member('unknown', 4, ['water'], '', [move('미확인기', null)])])
  assert.equal(row(unknown, 'water', 'offense').cells[0].multiplier, null)
  assert.equal(row(unknown, 'water', 'offense').cells[0].incomplete, true)
  const partial = analyze([member('partial', 0, ['water'], '', [move('얼음기술', 'ice'), move('미확인기', null)])])
  assert.equal(row(partial, 'fire', 'offense').resistCount, 0, 'unverified move prevents definitive resisted total')
  assert.ok(unknown.warnings.some(message => message.includes('미확인기')))
  const updated = analyze([member('blank', 4, ['water'], '', [move('파멸의빛', 'fairy')])])
  assert.equal(row(updated, 'dragon', 'offense').cells[0].multiplier, 2)
  assert.equal(row(updated, 'dragon', 'offense').count, 1)
})

test('display metadata keeps dynamic moves in party coverage while calculation-only gates stay in App', () => {
  const shell = resolveAbilityAdjustedMoveMeta('셸암즈', { type: 'poison', category: 'special', power: 90 }, '')
  const ragingBull = resolveAbilityAdjustedMoveMeta('레이징불', { type: 'normal', category: 'physical', power: 90 }, '', 'none', null, 'tauros-paldean')
  assert.deepEqual([shell?.type, shell?.category], ['poison', 'special'])
  assert.deepEqual([ragingBull?.type, ragingBull?.category], ['fighting', 'physical'])
  const analysis = analyze([member('slowbro-galarian', 0, ['poison', 'psychic'], '', [{ name: '셸암즈', type: shell?.type, category: shell?.category }])])
  assert.equal(row(analysis, 'fairy', 'offense').cells[0].multiplier, 2)
  assert.equal(row(analysis, 'fairy', 'offense').cells[0].moves[0], '셸암즈')
  assert.match(partyViewSource, /resolveAbilityAdjustedMoveMeta\(name, base, ability, 'none', null, row\.key\)/)
  assert.doesNotMatch(source, /resolveAbilityAdjustedMoveMeta\(/)
  assert.match(source, /resolveCalculableMoveMeta\(/)
})

let server, Panel, totalClass
test.before(async () => { server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] } }); const module = await server.ssrLoadModule('/src/features/party/PartyAnalysisPanel.tsx'); Panel = module.PartyAnalysisPanel; totalClass = module.partyTotalClass })
test.after(async () => { await server?.close() })
test('SSR renders two semantic 18-row tables, six fixed slot headings and numeric cells', () => {
  const html = renderToStaticMarkup(React.createElement(Panel, { analysis: analyze(members), language: 'ko', loading: false }))
  assert.equal((html.match(/<table\b/g) ?? []).length, 2)
  assert.equal((html.match(/<tbody>/g) ?? []).length, 2)
  assert.equal((html.match(/<tr\b/g) ?? []).length, 40)
  assert.equal((html.match(/scope="row"/g) ?? []).length, 36)
  assert.equal((html.match(/scope="col"/g) ?? []).length, 18)
  assert.match(html, /4×/)
  assert.match(html, /0×/)
  assert.match(html, /특성/)
  assert.match(html, /프리즈드라이/)
  assert.match(html, /파멸의빛/)
  assert.match(html, /2×/)
  assert.match(html, /빈 슬롯/)
  assert.match(html, /<caption class="visually-hidden">.*?등록 공격기/)
  assert.match(html, /등록 공격기 타점/)
  assert.match(html, />약점</)
  assert.doesNotMatch(html, /등록 공격기 커버리지|약점공략/)
  assert.match(html, /scope="colgroup"/)
  const unknownHtml = renderToStaticMarkup(React.createElement(Panel, { analysis: analyze([member('unknown', 4, ['water'], '', [move('미확인기', null)])]), language: 'ko', loading: false }))
  assert.match(unknownHtml, /확인되지 않은 기술/)
  assert.match(unknownHtml, />\?</)
  const emptyHtml = renderToStaticMarkup(React.createElement(Panel, { analysis: analyze([member('no-attacks', 4, ['water'])]), language: 'ko', loading: false }))
  assert.equal((emptyHtml.match(/<table\b/g) ?? []).length, 1, 'an empty offense matrix should collapse to a concise state')
  assert.match(emptyHtml, /class="muted party-analysis-empty">등록 공격기 없음<\/p>/)
})

test('count colors distinguish 0–6 and invert meaning between defensive weakness and offensive coverage', () => {
  assert.equal(typeof totalClass, 'function')
  for (const tone of ['risk', 'support']) {
    const classes = Array.from({ length: 7 }, (_, count) => totalClass(tone, count))
    assert.equal(new Set(classes).size, 7)
    classes.forEach((value, count) => assert.ok(value.includes(`total-${tone}`) && value.includes(`total-count-${count}`)))
    assert.equal(totalClass(tone, null), 'party-analysis-total')
  }
  const six = Array.from({ length: 6 }, (_, slot) => member(`normal-${slot}`, slot, ['normal'], '', [move('무릎차기', 'fighting', 'physical')]))
  const html = renderToStaticMarkup(React.createElement(Panel, { analysis: analyze(six), language: 'ko', loading: false }))
  const bodies = [...html.matchAll(/<tbody>(.*?)<\/tbody>/gs)].map(match => match[1])
  const defenseFighting = bodies[0].match(/격투<\/th>(.*?)<\/tr>/s)[1]
  const offenseNormal = bodies[1].match(/노말<\/th>(.*?)<\/tr>/s)[1]
  const offenseGhost = bodies[1].match(/고스트<\/th>(.*?)<\/tr>/s)[1]
  assert.ok(defenseFighting.includes('party-analysis-total total-risk total-count-6'))
  assert.ok(offenseNormal.includes('party-analysis-total total-support total-count-6'))
  assert.ok(offenseGhost.includes('party-analysis-total total-risk total-count-6'))
  const pending = renderToStaticMarkup(React.createElement(Panel, { analysis: analyze(six), language: 'ko', loading: true })).split('<tbody>')[2]
  assert.doesNotMatch(pending, /class="party-analysis-total total-(?:risk|support)/)
})

test('selected partial and loading offense details retain the matrix uncertainty markers', () => {
  const originalUseState = React.useState
  React.useState = () => ['offense:fire:0', () => {}]
  try {
    const analysis = analyze([member('partial', 0, ['water'], '', [move('냉동빔', 'ice'), move('미확인기', null)])])
    const html = renderToStaticMarkup(React.createElement(Panel, { analysis, language: 'ko', loading: false }))
    const detail = html.slice(html.indexOf('class="party-analysis-detail"'))
    assert.ok(detail.includes('partial · ≥0.5×'), 'selected detail must not turn the known lower bound into an exact value')
    assert.ok(detail.includes('미확인') || detail.includes('확인된 기술 기준'), 'partial details retain an explanation')
    const loadingHtml = renderToStaticMarkup(React.createElement(Panel, { analysis, language: 'ko', loading: true }))
    const offense = loadingHtml.slice(loadingHtml.indexOf('<caption class="visually-hidden">등록 공격기'))
    assert.match(offense, /<span>\?<\/span>/)
    const pendingDetail = loadingHtml.slice(loadingHtml.indexOf('class="party-analysis-detail"'))
    assert.ok(pendingDetail.includes('partial · ?') && pendingDetail.includes('불러오는 중'))
    const emptyHtml = renderToStaticMarkup(React.createElement(Panel, { analysis: analyze([member('partial', 0, ['water'])]), language: 'ko', loading: false }))
    assert.doesNotMatch(emptyHtml, /class="party-analysis-detail"/, 'a collapsed offense matrix cannot retain an orphan selected detail')
  } finally {
    React.useState = originalUseState
  }
})
