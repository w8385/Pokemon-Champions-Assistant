import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { CHAMPIONS_ITEM_OPTIONS } from '../../../src/domain/champions/championsItems.ts'
import { championsData, additionalFormSpecs } from '../../../src/domain/champions/effectiveRoster.ts'
import { requiredMegaStone, classifyHeldItem } from '../../../src/domain/champions/itemIdentity.ts'

const root = new URL('../../..', import.meta.url)
const source = JSON.parse(readFileSync(new URL('../../../data/champions-item-approval.json', import.meta.url)))
const reportPath = new URL('../../../reports/championsOnlyItemApprovalReport.json', import.meta.url)
const report = JSON.parse(readFileSync(reportPath))
const run = (...args) => spawnSync('node', ['scripts/generators/build-champions-item-whitelist.mjs', ...args], { cwd: root.pathname, encoding: 'utf8', env: { ...process.env, HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1' } })

test('pinned Regulation M-D namespace produces the exact 93 ordinary items and 85 form stones', () => {
  const rows = source.sourceRows
  assert.equal(rows.length, 178)
  assert.equal(new Set(rows.map(row => row.sourceItemId)).size, 178)
  assert.equal(source.rawItemSha256, 'cf0f830f43d5ddd59909d7b94ce96125cc97b7fdadae71e7a2de7508a5d72ba3')
  assert.equal(source.rawJapaneseNamesSha256, 'f40f95233759cf9bfa25d90cdbbd94cab0c051b01be35b15032b6ebb35ab878a')
  assert.equal(createHash('sha256').update(readFileSync(new URL('../../../data/champions-item-approval.json', import.meta.url))).digest('hex'), '497d121f01c91871eef90282fac501d6a54b003d426a9206c90618dacc333a5f')
  assert.deepEqual(new Set(CHAMPIONS_ITEM_OPTIONS), new Set(source.approvedOrdinary.map(row => row.canonical)))
  assert.deepEqual(new Set([...championsData.rows, ...additionalFormSpecs].map(row => requiredMegaStone(row.key)).filter(Boolean)), new Set(source.requiredStones.map(row => row.canonical)))
  assert.equal(report.usagePageCount, 0)
  assert.equal(report.opendataItemCount, 0)
  assert.equal(report.currentVersionVerified, true)
  assert.equal(report.regulation, 'M-D')
  assert.equal(report.currentSeasonNumber, 9)
  assert.equal(report.sourceRowCount, 178)
  assert.equal(report.approvedOrdinaryCount, 93)
  assert.equal(report.requiredFormStoneCount, 85)
  assert.deepEqual(source.sourceOnlyUnconfirmed, [])
  for (const name of ['クラボのみ', 'モモンのみ', 'チーゴのみ', 'ナナシのみ', 'こだわりハチマキ', 'どくどくだま', 'かえんだま', 'こだわりメガネ', 'じゃくてんほけん', 'とつげきチョッキ', 'ビビリだま', 'ものまねハーブ']) {
    assert.equal(classifyHeldItem('garchomp', name).status, 'allowed', name)
  }
  assert.equal(rows.filter(row => row.categoryA === '8').length, 85)
  assert.equal(rows.filter(row => row.categoryA !== '8').length, 93)
})

test('offline approval check is byte/mtime invariant; the pre-M-D historical report is retained', () => {
  const before = readFileSync(reportPath)
  const mtime = statSync(reportPath).mtimeMs
  const result = run('--check')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readFileSync(reportPath), before)
  assert.equal(statSync(reportPath).mtimeMs, mtime)
  const historical = JSON.parse(readFileSync(new URL('../../../reports/championsItemWhitelistReport.json', import.meta.url)))
  assert.equal(historical.whitelistItemCount, 82)
})

test('opponent item input rejects newly typed unknown without mutating restored raw', () => {
  const app = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
  const owner = readFileSync(new URL('../../../src/features/single/useOpponentEntries.ts', import.meta.url), 'utf8')
  const commit = owner.slice(owner.indexOf('const commitOpponentItemInput ='), owner.indexOf('const commitOpponentAbilityInput ='))
  assert.match(app, /useOpponentEntries\(/)
  assert.match(readFileSync(new URL('../../../src/features/single/OpponentsPickView.tsx', import.meta.url), 'utf8'), /commitOpponentItemInput\(selectedOpp/)
  assert.match(commit, /draft === displayItemLabel\(member\.item, siteLanguage\)/)
  assert.match(commit, /classifyHeldItem\(member\.key, draft\)/)
  assert.match(commit, /if \(!\['none', 'allowed', 'required-stone'\]\.includes\(identity\.status\)\)/)
  assert.ok(commit.indexOf('setOpponents(next)') > commit.indexOf('classifyHeldItem(member.key, draft)'))
  assert.match(app, /item: typeof raw\.item === 'string' \? raw\.item : ''/)
})
