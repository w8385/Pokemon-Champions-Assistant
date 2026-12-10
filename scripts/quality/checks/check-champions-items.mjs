import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'

const rootDir = path.resolve(new URL('../../../', import.meta.url).pathname)
const source = await fs.readFile(path.join(rootDir, 'src', 'domain/champions/championsItems.ts'), 'utf8')
const appSource = await fs.readFile(path.join(rootDir, 'src', 'App.tsx'), 'utf8')
const itemPresentation = await fs.readFile(path.join(rootDir, 'src', 'shared/display/itemPresentation.ts'), 'utf8')
const speedRules = await fs.readFile(path.join(rootDir, 'src', 'domain/battle/statProjection.ts'), 'utf8')
const damageRules = await fs.readFile(path.join(rootDir, 'src', 'domain/battle/modifierRules.ts'), 'utf8')
const pokemonData = JSON.parse(await fs.readFile(path.join(rootDir, 'src', 'canonical-data/champions/pokemon_champions_verified_data.json'), 'utf8'))
const optionsMatch = source.match(/export const CHAMPIONS_ITEM_OPTIONS = \[([\s\S]*?)\] as const/)
if (!optionsMatch) throw new Error('Could not find CHAMPIONS_ITEM_OPTIONS')
const options = [...optionsMatch[1].matchAll(/["']([^"']+)["']/g)].map((entry) => entry[1])
const approvalBytes = await fs.readFile(path.join(rootDir, 'data', 'champions-item-approval.json'))
if (createHash('sha256').update(approvalBytes).digest('hex') !== '497d121f01c91871eef90282fac501d6a54b003d426a9206c90618dacc333a5f') throw new Error('pinned approval fixture changed')
const approval = JSON.parse(approvalBytes)

function parseRecord(name) {
  const match = source.match(new RegExp(`export const ${name}[^=]*= \\{([\\s\\S]*?)\\n\\}`))
  if (!match) throw new Error(`Could not find ${name}`)
  return new Map([...match[1].matchAll(/["']([^"']+)["']:\s*["']([^"']+)["']/g)].map((entry) => [entry[1], entry[2]]))
}

const ko = parseRecord('CHAMPIONS_ITEM_LABEL_KO')
const en = parseRecord('CHAMPIONS_ITEM_LABEL_EN')
const sprites = parseRecord('CHAMPIONS_ITEM_SPRITE_MAP')
const failures = []

if (!appSource.includes("from './shared/display/itemPresentation.ts'")) throw new Error('App does not import the real item presentation owner')
const megaMapMatch = itemPresentation.match(/const MEGA_STONE_SPRITE_BY_KEY[^=]*= \{([\s\S]*?)\n\}/)
if (!megaMapMatch) throw new Error('Could not find MEGA_STONE_SPRITE_BY_KEY')
const megaSprites = new Map([...megaMapMatch[1].matchAll(/["']([^"']+)["']:\s*["']([^"']+)["']/g)].map((entry) => [entry[1], entry[2]]))

async function assertPng(filename, label) {
  try {
    const buffer = await fs.readFile(path.join(rootDir, 'public', 'item-sprites', filename))
    const pngSignature = '89504e470d0a1a0a'
    if (buffer.length < 100 || buffer.subarray(0, 8).toString('hex') !== pngSignature) {
      failures.push(`${label}: invalid sprite file ${filename}`)
    }
  } catch {
    failures.push(`${label}: missing sprite file ${filename}`)
  }
}

for (const item of options) {
  if (!ko.get(item)) failures.push(`${item}: missing Korean label`)
  if (!en.get(item)) failures.push(`${item}: missing English label`)
  const sprite = sprites.get(item)
  if (!sprite) {
    failures.push(`${item}: missing sprite mapping`)
    continue
  }
  const filename = path.basename(sprite.endsWith('.png') ? sprite : `${sprite}.png`)
  await assertPng(filename, item)
}

if (ko.get('こだわりスカーフ') !== '구애스카프') failures.push('Choice Scarf Korean label mismatch')
if (en.get('こだわりスカーフ') !== 'Choice Scarf') failures.push('Choice Scarf English label mismatch')
if (sprites.get('こだわりスカーフ') !== 'choice-scarf') failures.push('Choice Scarf sprite mismatch')
if (!speedRules.includes("canonicalChampionsItemName(item).trim() === 'こだわりスカーフ'")) {
  failures.push('Speed calculator does not detect the canonical Choice Scarf item')
}
if (!appSource.includes('mySpeedNeeds(sampleRow, sampleCalcConfig, sampleCalcMember.item, scenario.speed)')) {
  failures.push('Speed cutoff calculator does not receive the held item')
}
if (!appSource.includes('if (isChoiceScarfItem(item)) speed = Math.floor(speed * 1.5)')) {
  failures.push('Speed cutoff calculator does not apply the held Choice Scarf')
}
if (appSource.includes('member.config.scarf || isChoiceScarfItem(member.item)') || appSource.includes('config.scarf || isChoiceScarfItem(item)')) {
  failures.push('Player speed calculator still accepts the hidden legacy scarf flag')
}
if (!appSource.includes('scarf: false,\n    speedStage: clampSpeedStage(config.speedStage)')) {
  failures.push('Saved player builds do not discard the hidden legacy scarf flag')
}
if (!damageRules.includes("canonicalAttackerItem === 'いのちのたま'")) {
  failures.push('Damage calculator does not apply Life Orb')
}
if (!damageRules.includes("finalMultiplier *= 1.3\n    notes.push('생명의구슬')")) {
  failures.push('Life Orb damage multiplier mismatch')
}
if (!appSource.includes("'いのちのたま': { ko: '공격 기술의 대미지 30% 증가.")) {
  failures.push('Life Orb tooltip summary is missing')
}
const expected = approval.approvedOrdinary.map(row => row.canonical)
if (options.length !== 93 || new Set(options).size !== 93 || options.some(item => !expected.includes(item))) failures.push(`approved ordinary item set mismatch: expected exact 93, got ${options.length}`)
if (approval.requiredStones.length !== 85 || new Set(approval.requiredStones.map(row => row.canonical)).size !== 85) failures.push('required stone set mismatch')
if (approval.sourceOnlyUnconfirmed.length) failures.push('M-D official item source must leave no pending items')
const pinned = new Map(approval.sourceRows.map(row => [row.sourceItemId, row.nameJa]))
if (approval.sourceRows.length !== 178 || pinned.size !== 178 || approval.approvedOrdinary.some(row => pinned.get(row.sourceItemId) !== row.canonical)) failures.push('pinned source namespace/label mismatch')
if (!damageRules.includes("canonicalAttackerItem === 'ノーマルジュエル' && moveType === 'normal'")) {
  failures.push('Damage calculator does not apply Normal Gem')
}
if (!damageRules.includes("moveType === 'ground' && canonicalDefenderItem === 'ふうせん'")) {
  failures.push('Damage calculator does not apply Air Balloon Ground immunity')
}
for (const seed of ['エレキシード', 'サイコシード', 'ミストシード', 'グラスシード']) {
  if (!damageRules.includes(`canonicalDefenderItem === '${seed}'`)) failures.push(`Damage calculator does not apply ${seed}`)
}
if (!damageRules.includes("mode === 'physical' && canonicalAttackerItem === 'こだわりハチマキ'")) failures.push('Choice Band damage multiplier missing')
if (!damageRules.includes("mode === 'special' && canonicalAttackerItem === 'こだわりメガネ'")) failures.push('Choice Specs damage multiplier missing')
if (!damageRules.includes("mode === 'special' && canonicalDefenderItem === 'とつげきチョッキ'")) failures.push('Assault Vest defense multiplier missing')

const megaKeys = pokemonData.rows.map((row) => row.key).filter((key) => key.startsWith('mega-'))
for (const key of megaKeys) {
  const sprite = megaSprites.get(key)
  if (!sprite) {
    failures.push(`${key}: missing Mega Stone sprite mapping`)
    continue
  }
  const filename = path.basename(sprite.endsWith('.png') ? sprite : `${sprite}.png`)
  await assertPng(filename, key)
}

if (failures.length) {
  console.error(failures.join('\n'))
  process.exit(1)
}
console.log(`Champions items OK: ${options.length} held items and ${megaKeys.length} Mega Stones.`)
