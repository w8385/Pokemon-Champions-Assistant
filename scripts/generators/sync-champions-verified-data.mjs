import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { actualStat } from '../../src/domain/champions/statMechanics.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '../..')
const verifiedDataPath = path.join(root, 'src', 'canonical-data/champions/pokemon_champions_verified_data.json')
const reportPath = path.join(root, 'reports', 'championsVerifiedDataSyncReport.json')
const CHAMPOUT_COMMIT = 'c58cd0e1c932dc9c8e89ddc14451a0a15051cec8'
const CHAMPOUT_BASE = `https://raw.githubusercontent.com/projectpokemon/champout/${CHAMPOUT_COMMIT}/`
const sourceDirIndex = process.argv.indexOf('--source-dir')
if (sourceDirIndex >= 0 && !process.argv[sourceDirIndex + 1]) throw new Error('Missing --source-dir value')
const sourceDir = sourceDirIndex >= 0 ? path.resolve(process.argv[sourceDirIndex + 1]) : null
const PINNED_SOURCE_FILES = {
  'masterdata/personal.json': 'c78b3fe3a00a44ff848add0f19a3883c136da8943c0f47d102112ca159098a02',
  'rom-txt/kor/tokusei.json': '738b4e6ef25e67b591b4c3df014be1c7fc43c1164e8bcf8502d57b4b318b75d1',
  'rom-txt/usa/tokusei.json': 'f6232a5457d3725fe8c075a32a46f66ade2e49ff4a049646b3c44ef318539e12',
}

const REGULATION_MC_ROSTER_URL = 'https://web-view.app.pokemonchampions.jp/battle/pages/events/rs178713870219xeaaio/ja/pokemon.html'
const REGULATION_MD_ROSTER_ROOT = 'https://web-view.app.pokemonchampions.jp/battle/pages/events/rs179440087330payxlf'
const OFFICIAL_REGULATION_ROSTER_URL = `${REGULATION_MD_ROSTER_ROOT}/ja/pokemon.html`
const OFFICIAL_REGULATION_ITEM_URL = `${REGULATION_MD_ROSTER_ROOT}/ja/item.html`
const CURRENT_REGULATION = {
  id: 'M-D',
  startsAt: '2026-12-02T02:00:00.000Z',
  endsAt: '2027-03-03T01:59:00.000Z',
  rosterUrl: OFFICIAL_REGULATION_ROSTER_URL,
  itemUrl: OFFICIAL_REGULATION_ITEM_URL,
  noticeUrl: 'https://champions-news.pokemon-home.com/ko/page/878.html',
}
const CHAMPIONS_EFFORT_PER_STAT_CAP = JSON.parse(await fs.readFile(path.join(root, 'src', 'canonical-data/champions/effortLimits.json'), 'utf8')).perStat
const TYPE_KO_BY_KEY = JSON.parse(await fs.readFile(path.join(root, 'src', 'assets/typeKoLabels.json'), 'utf8'))
const SOURCE_TYPES = ['normal', 'fighting', 'flying', 'poison', 'ground', 'rock', 'bug', 'ghost', 'steel', 'fire', 'water', 'grass', 'electric', 'psychic', 'ice', 'dragon', 'dark', 'fairy']

const ADDED_CODE_TO_KEY = {
  '0326-000': 'grumpig', '0330-000': 'flygon', '0335-000': 'zangoose', '0336-000': 'seviper',
  '0352-000': 'kecleon', '0377-000': 'regirock', '0378-000': 'regice', '0379-000': 'registeel',
  '0380-000': 'latias', '0381-000': 'latios', '0474-000': 'porygon-z', '0485-000': 'heatran',
  '0486-000': 'regigigas', '0615-000': 'cryogonal', '0638-000': 'cobalion', '0639-000': 'terrakion',
  '0640-000': 'virizion', '0658-001': 'greninja-battle-bond', '0894-000': 'regieleki',
  '0895-000': 'regidrago', '0945-000': 'grafaiai', '0973-000': 'flamigo', '0977-000': 'dondozo',
  '0978-000': 'tatsugiri', '0978-001': 'tatsugiri-droopy', '0978-002': 'tatsugiri-stretchy',
}
const POKEAPI_FORM_ID_BY_CODE = { '0658-001': 10116, '0978-001': 10258, '0978-002': 10259 }
const NEW_MEGA_FORMS = [
  { key: 'mega-latias', primaryId: '0380001', name_ko: '메가라티아스', name_en: 'Mega Latias', name_ja: 'メガラティアス', sprite: 'https://www.serebii.net/pokemon/art/380-m.png' },
  { key: 'mega-latios', primaryId: '0381001', name_ko: '메가라티오스', name_en: 'Mega Latios', name_ja: 'メガラティオス', sprite: 'https://www.serebii.net/pokemon/art/381-m.png' },
  { key: 'mega-heatran', primaryId: '0485001', name_ko: '메가히드런', name_en: 'Mega Heatran', name_ja: 'メガヒードラン', sprite: 'https://www.serebii.net/pokemon/art/485-m.png' },
  { key: 'mega-tatsugiri-curly', primaryId: '0978003', name_ko: '메가싸리용 (젖힌 모습)', name_en: 'Mega Tatsugiri (Curly Form)', name_ja: 'メガシャリタツ (そったすがた)', sprite: 'https://www.serebii.net/pokemon/art/978-m.png' },
  { key: 'mega-tatsugiri-droopy', primaryId: '0978004', name_ko: '메가싸리용 (늘어진 모습)', name_en: 'Mega Tatsugiri (Droopy Form)', name_ja: 'メガシャリタツ (たれたすがた)', sprite: 'https://www.serebii.net/pokemon/art/978-md.png' },
  { key: 'mega-tatsugiri-stretchy', primaryId: '0978005', name_ko: '메가싸리용 (뻗은 모습)', name_en: 'Mega Tatsugiri (Stretchy Form)', name_ja: 'メガシャリタツ (のびたすがた)', sprite: 'https://www.serebii.net/pokemon/art/978-ms.png' },
]

function speedTemplate(base, boosted, scarf) {
  let value = actualStat(base, CHAMPIONS_EFFORT_PER_STAT_CAP, boosted ? 1.1 : 1)
  if (scarf) value = Math.floor(value * 1.5)
  return value
}

function buildRow({ key, canonicalFormSlug, name_ko, name_en, name_ja, types, abilities, abilities_ko, stats, sprite, sprite_status, id }) {
  return {
    id, key, canonicalFormSlug, name_ko, name_en, name_ja, types,
    types_ko: types.map((type) => TYPE_KO_BY_KEY[type] ?? type), abilities, abilities_ko,
    hp: stats.hp, attack: stats.attack, defense: stats.defense, spAttack: stats.spAttack, spDefense: stats.spDefense, speed: stats.speed,
    fast: speedTemplate(stats.speed, true, false), neutral: speedTemplate(stats.speed, false, false),
    uninvested: actualStat(stats.speed, 0, 1), scarf_fast: speedTemplate(stats.speed, true, true),
    scarf_neutral: speedTemplate(stats.speed, false, true), sprite, sprite_status,
  }
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'Pokemon-Champions-Assistant regulation sync' } })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  return res.text()
}

async function readPinnedSource(relativePath) {
  const bytes = sourceDir
    ? await fs.readFile(path.join(sourceDir, relativePath))
    : Buffer.from(await (await fetch(`${CHAMPOUT_BASE}${relativePath}`)).arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== PINNED_SOURCE_FILES[relativePath]) throw new Error(`${relativePath}: source SHA-256 mismatch ${actual}`)
  return JSON.parse(bytes.toString('utf8'))
}

function parseRoster(html) {
  const match = html.match(/const pokemons = (\[[\s\S]*?\]);/)
  if (!match) throw new Error('Failed to parse official regulation roster')
  return JSON.parse(match[1])
}

function labelsByIndex(source) {
  return new Map(source.mSDataSet.map((entry) => [Number(entry.Index), entry.OriginalText]))
}

function abilitySlug(label) {
  return label.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

function rowFromPersonal({ personal, key, canonicalFormSlug, names, sprite, spriteStatus, abilityEn, abilityKo, id }) {
  const abilityIds = [...new Set([personal.toku0, personal.toku1, personal.toku2].map(Number))]
  const abilities = abilityIds.map((abilityId) => abilitySlug(abilityEn.get(abilityId) ?? `ability-${abilityId}`))
  const abilities_ko = abilityIds.map((abilityId) => abilityKo.get(abilityId) ?? abilities[abilityIds.indexOf(abilityId)])
  return buildRow({
    id, key, canonicalFormSlug, name_ko: names.ko, name_en: names.en, name_ja: names.ja,
    types: [...new Set([personal.type1, personal.type2].map(Number))].map((type) => SOURCE_TYPES[type]),
    abilities, abilities_ko,
    stats: { hp: Number(personal.hp), attack: Number(personal.atk), defense: Number(personal.def), spAttack: Number(personal.spatk), spDefense: Number(personal.spdef), speed: Number(personal.agi) },
    sprite, sprite_status: spriteStatus,
  })
}

async function main() {
  const [verifiedData, personalRows, abilityKoSource, abilityEnSource, mcHtml, mdJaHtml, mdKoHtml, mdEnHtml] = await Promise.all([
    fs.readFile(verifiedDataPath, 'utf8').then(JSON.parse),
    readPinnedSource('masterdata/personal.json'), readPinnedSource('rom-txt/kor/tokusei.json'), readPinnedSource('rom-txt/usa/tokusei.json'),
    fetchText(REGULATION_MC_ROSTER_URL), fetchText(`${REGULATION_MD_ROSTER_ROOT}/ja/pokemon.html`),
    fetchText(`${REGULATION_MD_ROSTER_ROOT}/ko/pokemon.html`), fetchText(`${REGULATION_MD_ROSTER_ROOT}/en/pokemon.html`),
  ])
  const mcRows = parseRoster(mcHtml)
  const localizedRows = { ja: parseRoster(mdJaHtml), ko: parseRoster(mdKoHtml), en: parseRoster(mdEnHtml) }
  const mdCodes = localizedRows.ja.map(([code]) => code)
  for (const language of ['ko', 'en']) {
    if (localizedRows[language].map(([code]) => code).join() !== mdCodes.join()) throw new Error(`M-D ${language} roster identity mismatch`)
  }
  const mcCodes = new Set(mcRows.map(([code]) => code))
  const addedCodes = mdCodes.filter((code) => !mcCodes.has(code))
  if (mcRows.length !== 262 || mdCodes.length !== 288 || addedCodes.length !== 26) throw new Error(`Unexpected official roster counts M-C=${mcRows.length}, M-D=${mdCodes.length}, added=${addedCodes.length}`)
  if (addedCodes.some((code) => !ADDED_CODE_TO_KEY[code]) || Object.keys(ADDED_CODE_TO_KEY).some((code) => !addedCodes.includes(code))) throw new Error('M-D added roster codes differ from the reviewed identity map')

  const personalById = new Map(personalRows.map((entry) => [entry.id, entry]))
  const abilityKo = labelsByIndex(abilityKoSource)
  const abilityEn = labelsByIndex(abilityEnSource)
  const localizedNames = Object.fromEntries(mdCodes.map((code, index) => [code, { ja: localizedRows.ja[index][2], ko: localizedRows.ko[index][2], en: localizedRows.en[index][2] }]))
  const currentRows = verifiedData.rows ?? []
  const mdKeys = new Set([...Object.values(ADDED_CODE_TO_KEY), ...NEW_MEGA_FORMS.map((entry) => entry.key)])
  const baseRows = currentRows.filter((row) => !mdKeys.has(row.key))
  if (baseRows.length !== 332 || new Set(baseRows.map((row) => row.key)).size !== 332) {
    throw new Error(`Unexpected pre-M-D app roster size ${baseRows.length}`)
  }
  const currentKeys = new Set(baseRows.map((row) => row.key))
  const added = []

  for (const code of addedCodes) {
    const key = ADDED_CODE_TO_KEY[code]
    if (currentKeys.has(key)) continue
    const primaryId = code.replace('-', '')
    const personal = personalById.get(primaryId)
    if (!personal) throw new Error(`${key}: missing pinned personal row ${primaryId}`)
    const formId = POKEAPI_FORM_ID_BY_CODE[code]
    const dex = Number(code.slice(0, 4))
    const row = rowFromPersonal({ personal, key, canonicalFormSlug: code.endsWith('-000') ? 'base' : key, names: localizedNames[code], id: formId ?? dex,
      sprite: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${formId ?? dex}.png`, spriteStatus: 'pokeapi-official-artwork', abilityEn, abilityKo })
    currentKeys.add(key)
    added.push({ source: 'regulation-m-d-roster', officialCode: code, primaryId, row })
  }

  for (const config of NEW_MEGA_FORMS) {
    if (currentKeys.has(config.key)) continue
    const personal = personalById.get(config.primaryId)
    if (!personal) throw new Error(`${config.key}: missing pinned personal row ${config.primaryId}`)
    const row = rowFromPersonal({ personal, key: config.key, canonicalFormSlug: config.key, names: { ko: config.name_ko, en: config.name_en, ja: config.name_ja },
      id: Number(config.primaryId.slice(0, 4)), sprite: config.sprite, spriteStatus: 'regulation-m-d-verified-artwork', abilityEn, abilityKo })
    currentKeys.add(config.key)
    added.push({ source: 'regulation-m-d-mega', officialCode: null, primaryId: config.primaryId, row })
  }

  if (added.length !== 32) throw new Error(`Expected 32 new app rows, got ${added.length}`)
  const nextRows = [...baseRows, ...added.map((entry) => entry.row)]
  if (nextRows.length !== 364 || new Set(nextRows.map((row) => row.key)).size !== 364) throw new Error(`Unexpected M-D app roster size ${nextRows.length}`)
  verifiedData.rows = nextRows
  verifiedData.regulation = CURRENT_REGULATION
  verifiedData.verified_sprite_count = nextRows.filter((row) => row.sprite).length
  verifiedData.total = nextRows.length
  await fs.writeFile(verifiedDataPath, `${JSON.stringify(verifiedData, null, 2)}\n`)

  const report = {
    generatedAt: new Date().toISOString(), sourceCommit: CHAMPOUT_COMMIT, sourceSha256: PINNED_SOURCE_FILES,
    regulation: CURRENT_REGULATION, previousRosterUrl: REGULATION_MC_ROSTER_URL,
    previousOfficialEntryCount: mcRows.length, officialEntryCount: mdCodes.length, officialAddedEntryCount: addedCodes.length,
    officialAddedCodes: addedCodes, addedCount: added.length,
    added: added.map(({ source, officialCode, primaryId, row }) => ({ source, officialCode, primaryId, id: row.id, key: row.key, canonicalFormSlug: row.canonicalFormSlug, name_ko: row.name_ko, name_en: row.name_en, abilities: row.abilities })),
    totalRows: nextRows.length,
  }
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  console.log(`Added ${added.length} M-D rows -> ${path.relative(root, verifiedDataPath)}`)
  console.log(`Wrote report -> ${path.relative(root, reportPath)}`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
