import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { reviewedChampionsScalars, FIXTURE } from './reviewed-champions-scalars.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const input = relative => path.join(root, relative)
const SOURCE = 'src/canonical-data/champions/dexGameMoveIndex.json'
const EVIDENCE = 'src/canonical-data/champions/championsMoveMetaLegacyEvidence.json'
const LEGACY_REPORT = 'reports/championsMoveMetaLegacyReport.json'
const OVERRIDES = 'src/canonical-data/champions/championsMoveMetaOverrides.json'
const ALIASES = 'src/canonical-data/champions/championsMoveMetaNameAliases.json'
const SOURCE_ONLY_EVIDENCE = 'src/canonical-data/champions/championsMoveMetaSourceOnlyEvidence.json'
const EVIDENCE_SHA256 = '183edc049bfaf73369301985b4e03b0b0da188e47e19f87acedb9727cc05ec35'
const SOURCE_SHA256 = '9c03ea08072c2216720d9b529a922be1464bd7fa034d05aa19bb8ad510bb587b'
const LEGACY_REPORT_SHA256 = '406acf626f4184056faa9e3e33ac4c5a2152188ca0fbbc20bad2bbd8dbf5a2b4'
const SOURCE_ONLY_EVIDENCE_SHA256 = '15248ffe96e50502c70266a0b713d61c09be5d5ee3a85f402d6722ac7c045bd7'
const SOURCE_COMMIT = 'c58cd0e1c932dc9c8e89ddc14451a0a15051cec8'
const SOURCE_DATE = '2026-12-03'
const SOURCE_WAZA_SHA256 = '60de666c5bfe80d2a8f72171d81594d3e039183b05b586c5062493ba6bef8ce6'

function options(args) {
  const result = { check: false, output: input('src/canonical-data/champions/championsLearnedMoveMeta.json'), report: input('reports/championsMoveMetaReport.json') }
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--offline') continue
    if (arg === '--check') { result.check = true; continue }
    if (arg === '--output' || arg === '--report') {
      if (!args[index + 1]) throw Error(`missing value for ${arg}`)
      result[arg.slice(2)] = path.resolve(args[++index])
      continue
    }
    throw Error(`unknown argument ${arg}`)
  }
  if (result.output === result.report) throw Error('output and report must be different files')
  return result
}

async function readPinned(relative, expectedSha) {
  const bytes = await fs.readFile(input(relative))
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== expectedSha) throw Error(`${relative} hash mismatch: ${actual}; review pinned input before rebuilding`)
  return JSON.parse(bytes)
}

async function readJson(relative) {
  return JSON.parse(await fs.readFile(input(relative),'utf8'))
}

function assert(condition, message) {
  if (!condition) throw Error(message)
}

function normalizeSourceOnlyMove(name, row) {
  const expectedFields = ['accuracy','category','id','power','pp','priority']
  assert(JSON.stringify(Object.keys(row).sort()) === JSON.stringify(expectedFields),`unexpected source-only fields: ${name}`)
  for (const field of expectedFields) assert(/^\d+$/.test(row[field]),`invalid source-only scalar: ${name}.${field}`)
  const category = ['physical','special','status'][Number(row.category)]
  assert(category,`invalid source-only category: ${name}.${row.category}`)
  const power = Number(row.power)
  const accuracy = Number(row.accuracy)
  const pp = Number(row.pp)
  const priority = Number(row.priority)
  return {
    category,
    power: power === 0 ? null : power,
    accuracy: accuracy > 100 ? null : accuracy,
    pp: pp === 0 ? null : pp,
    priority,
  }
}

function validateAliases(source, aliases) {
  const neighbors = new Map()
  for (const [left,right] of Object.entries(aliases)) {
    for (const [name,other] of [[left,right],[right,left]]) {
      if (!neighbors.has(name)) neighbors.set(name,new Set())
      neighbors.get(name).add(other)
    }
  }
  const visited = new Set()
  let anchored = 0, sourceLess = 0
  for (const name of neighbors.keys()) {
    if (visited.has(name)) continue
    const queue = [name], ids = new Set([source[name]?.id].filter(id=>id != null))
    visited.add(name)
    for (const current of queue) for (const next of neighbors.get(current) ?? []) {
      if (visited.has(next)) continue
      visited.add(next); queue.push(next)
      if (source[next]) ids.add(source[next].id)
    }
    assert(ids.size <= 1,`alias component has conflicting source IDs: ${queue.join(', ')}`)
    if (ids.size) anchored++; else sourceLess++
  }
  return { anchored, sourceLess }
}

async function build() {
  const [source, legacy, previousReport, overrides, aliases, sourceOnlyEvidence] = await Promise.all([
    readPinned(SOURCE,SOURCE_SHA256),readPinned(EVIDENCE,EVIDENCE_SHA256),
    readPinned(LEGACY_REPORT,LEGACY_REPORT_SHA256),readJson(OVERRIDES),readJson(ALIASES),
    readPinned(SOURCE_ONLY_EVIDENCE,SOURCE_ONLY_EVIDENCE_SHA256),
  ])
  const sourceNames = Object.keys(source), legacyNames = Object.keys(legacy)
  const historical = legacyNames.filter(name=>!Object.hasOwn(source,name))
  const intersection = sourceNames.filter(name=>Object.hasOwn(legacy,name))
  assert(sourceNames.length === 520 && new Set(sourceNames.map(name=>source[name].id)).size === 520,'pinned source IDs must be unique and complete')
  assert(legacyNames.length === 731 && intersection.length === 509 && historical.length === 222,'legacy evidence coverage changed')
  for (const [name,row] of Object.entries(source)) assert(Number.isInteger(row.id) && row.sourceKo && typeof row.type === 'string' && row.type,`invalid source row ${name}`)
  assert(sourceOnlyEvidence.source?.repo === 'projectpokemon/champout' && sourceOnlyEvidence.source?.commit === SOURCE_COMMIT && sourceOnlyEvidence.source?.date === SOURCE_DATE,'source-only snapshot provenance changed')
  assert(sourceOnlyEvidence.source?.rawFile === 'masterdata/waza.json' && sourceOnlyEvidence.source?.rawSha256 === SOURCE_WAZA_SHA256,'source-only raw waza provenance changed')
  assert(JSON.stringify(sourceOnlyEvidence.source?.fields) === JSON.stringify(['id','category','power','accuracy','pp','priority']),'source-only field ownership changed')
  const sourceOnlyNames = sourceNames.filter(name=>!Object.hasOwn(legacy,name))
  const sourceOnlyEvidenceNames = Object.keys(sourceOnlyEvidence.moves)
  assert(sourceOnlyNames.length === 11 && sourceOnlyEvidenceNames.length === 10,'source-only evidence coverage changed')
  assert(JSON.stringify(sourceOnlyNames.filter(name=>name !== '볼가득넣기').sort()) === JSON.stringify(sourceOnlyEvidenceNames.sort()),'source-only evidence names changed')
  const normalizedSourceOnly = Object.fromEntries(sourceOnlyEvidenceNames.map(name=>{
    assert(source[name]?.id === Number(sourceOnlyEvidence.moves[name].id),`source-only ID mismatch: ${name}`)
    return [name,normalizeSourceOnlyMove(name,sourceOnlyEvidence.moves[name])]
  }))
  for (const [name,fields] of Object.entries(overrides)) {
    assert(!Object.hasOwn(fields,'id') && !Object.hasOwn(fields,'type'),`override must not own ID/type: ${name}`)
    if (!Object.hasOwn(legacy,name)) {
      assert(name === '볼가득넣기' && source[name]?.id === 747 && JSON.stringify(fields) === JSON.stringify({category:'status'}),`override without evidence: ${name}`)
      continue
    }
    for (const [field,value] of Object.entries(fields)) {


      const pinnedCrit = { '얼음숨결': 524, '업어후리기': 480 }
      if (field === 'alwaysCrit' && value === true && source[name]?.id === pinnedCrit[name]) continue
      assert(JSON.stringify(legacy[name][field]) === JSON.stringify(value),`override differs from frozen evidence: ${name}.${field}`)
    }
  }
  const aliasComponents = validateAliases(source,aliases)
  const generated = {}

  for (const name of sourceNames) {
    const evidence = legacy[name]
    const nonType = { ...evidence }
    delete nonType.type
    generated[name] = evidence
      ? { type: source[name].type, ...nonType }
      : { type: source[name].type, ...(normalizedSourceOnly[name] ?? { category: null, power: null, accuracy: null, pp: null, priority: null }) }
  }

  for (const name of historical) generated[name] = legacy[name]
  for (const [name,fields] of Object.entries(overrides)) generated[name] = { ...generated[name], ...fields }



  const {manifest,ledger} = await reviewedChampionsScalars(root,source,generated)
  for (const {name,field,value} of ledger) generated[name][field] = value

  const oldMatches = previousReport.generatedMoves
  assert(Array.isArray(oldMatches) && oldMatches.length === legacyNames.length,'historical match provenance missing')
  assert(new Set(oldMatches.map(row=>row.moveName)).size === legacyNames.length && oldMatches.every(row=>Object.hasOwn(legacy,row.moveName)), 'historical match names differ from frozen evidence')
  const report = {


    source: {
      identityAndType: 'src/dexGameMoveIndex.json',
      historicalFieldEvidence: 'src/championsMoveMetaLegacyEvidence.json',
      historicalMatchProvenance: LEGACY_REPORT,
      manualOverrides: 'src/championsMoveMetaOverrides.json',
      aliases: 'src/championsMoveMetaNameAliases.json',
      sourceOnlyFieldEvidence: SOURCE_ONLY_EVIDENCE,
      offline: true,
      sourceSnapshot: `projectpokemon/champout@${SOURCE_COMMIT} (${SOURCE_DATE} pinned)`,
      sourceWazaSha256: SOURCE_WAZA_SHA256,
      reviewedScalarLayer: {fixture:FIXTURE,commit:manifest.commit,authority:'18 reviewed numeric power/accuracy fields only; after historical override validation; Smogon simulator, not official game source'},
    },
    totals: {
      pinnedIds: sourceNames.length,
      sharedLegacyRows: intersection.length,
      legacyOnlyRows: historical.length,
      sourceOnlyRows: sourceNames.length - intersection.length,
      sourceOnlyFieldEvidenceRows: sourceOnlyEvidenceNames.length,
      generatedMetaMoves: Object.keys(generated).length,
      aliasAnchoredComponents: aliasComponents.anchored,
      aliasSourceLessComponents: aliasComponents.sourceLess,
      reviewedPowerFields: 15,
      reviewedAccuracyFields: 3,
    },

    generatedMoves: [...oldMatches, ...sourceNames.filter(name=>!legacy[name]).map(name=>({moveName:name,apiName:null,ko:null,en:null}))],
    reviewedScalars: ledger,
  }
  return { generated, report }
}

async function main() {
  const targets = options(process.argv.slice(2))
  const {generated,report} = await build()
  const outputs = [[targets.output,`${JSON.stringify(generated,null,2)}\n`],[targets.report,`${JSON.stringify(report,null,2)}\n`]]
  if (targets.check) {
    for (const [target,expected] of outputs) {
      const actual = await fs.readFile(target,'utf8').catch(()=>null)
      assert(actual === expected,`stale or missing generated output: ${target}`)
    }
    console.log('offline move metadata and report are byte-identical; no files written')
    return
  }
  for (const [target,content] of outputs) {
    await fs.mkdir(path.dirname(target),{recursive:true})
    await fs.writeFile(target,content)
  }
  console.log(`offline metadata ${Object.keys(generated).length} rows; historical evidence 731 rows; HTTP 0`)
}

main().catch(error=>{console.error(error);process.exitCode=1})
