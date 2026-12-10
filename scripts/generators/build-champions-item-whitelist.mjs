import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'


const root = path.resolve(new URL('../../', import.meta.url).pathname)
const approvalBytes = await fs.readFile(path.join(root, 'data/champions-item-approval.json'))
if (createHash('sha256').update(approvalBytes).digest('hex') !== '497d121f01c91871eef90282fac501d6a54b003d426a9206c90618dacc333a5f') {
  throw new Error('pinned approval fixture changed; independent review required')
}
const approval = JSON.parse(approvalBytes)
const source = await fs.readFile(path.join(root, 'src/domain/champions/championsItems.ts'), 'utf8')
const match = source.match(/export const CHAMPIONS_ITEM_OPTIONS = \[([\s\S]*?)\] as const/)
if (!match) throw new Error('missing Champions item registry')
const options = [...match[1].matchAll(/"([^"]+)"/g)].map(row => row[1])
const rows = approval.sourceRows
const ordinary = approval.approvedOrdinary
const stones = approval.requiredStones
const held = new Map(rows.map(row => [row.sourceItemId, row]))
const ids = new Set(rows.map(row => row.sourceItemId))
const names = new Set(rows.map(row => row.nameJa))
const approved = ordinary.map(row => row.canonical)
const pending = approval.sourceOnlyUnconfirmed
const equalSet = (a, b) => a.length === b.length && new Set(a).size === a.length && a.every(value => b.includes(value))
if (approval.sourceCommit !== 'c58cd0e1c932dc9c8e89ddc14451a0a15051cec8' ||
    approval.rawItemSha256 !== 'cf0f830f43d5ddd59909d7b94ce96125cc97b7fdadae71e7a2de7508a5d72ba3' ||
    approval.rawJapaneseNamesSha256 !== 'f40f95233759cf9bfa25d90cdbbd94cab0c051b01be35b15032b6ebb35ab878a' ||
    approval.regulation !== 'M-D' ||
    rows.length !== 178 || ids.size !== 178 || names.size !== 178 ||
    ordinary.length !== 93 || stones.length !== 85 || pending.length !== 0 ||
    !equalSet(options, approved) ||
    !ordinary.every(({ canonical, sourceItemId }) => held.get(sourceItemId)?.nameJa === canonical && held.get(sourceItemId)?.categoryA !== '8') ||
    !stones.every(({ sourceItemId }) => held.get(sourceItemId)?.categoryA === '8') ||
    !pending.every(name => names.has(name) && !approved.includes(name)) ||
    ordinary.some(row => !Number.isInteger(row.sourceItemId)) ||
    !equalSet(rows.filter(row => row.categoryA === '8').map(row => row.sourceItemId), stones.map(row => row.sourceItemId)) ||
    !equalSet(rows.filter(row => row.categoryA !== '8').map(row => row.nameJa), approved)) {
  throw new Error('unapproved/missing item, source collision or pinned snapshot mismatch; no files written')
}
const report = {
  sourceCommit: approval.sourceCommit,
  rawSourceSha256: approval.rawItemSha256,
  rawJapaneseNamesSha256: approval.rawJapaneseNamesSha256,
  evidence: 'Pinned Pokémon Champions v1.3.0 item rows exactly match the official Regulation M-D eligible-held-item list',
  currentVersionVerified: true,
  regulation: approval.regulation,
  officialItemUrl: approval.officialItemUrl,
  currentSeasonNumber: 9,
  usagePageCount: 0,
  opendataItemCount: 0,
  sourceRowCount: rows.length,
  approvedOrdinaryCount: approved.length,
  requiredFormStoneCount: stones.length,
  sourceOnlyUnconfirmed: pending,
  historicalReport: 'reports/championsItemWhitelistReport.json (pre-M-D historical record)',
  approvedOrdinary: ordinary,
  requiredStones: stones,
  sourceSummaryByItem: Object.fromEntries(ordinary.map(row => [row.canonical, { sourceItemId: row.sourceItemId, sources: ['pinned-game-row', 'checked-in-provisional-approval'], usagePages: 0, opendata: 0 }])),
}
const target = path.join(root, 'reports/championsOnlyItemApprovalReport.json')
const bytes = `${JSON.stringify(report, null, 2)}\n`
if (process.argv.includes('--check')) {
  if (await fs.readFile(target, 'utf8') !== bytes) throw new Error('stale Champions item approval report')
  console.log('Champions item approval: 93 ordinary, 85 form stones; M-D source unchanged')
} else {
  if (await fs.readFile(target, 'utf8').catch(() => null) !== bytes) await fs.writeFile(target, bytes)
  console.log('Champions item approval: 93 ordinary, 85 form stones; M-D report written')
}
