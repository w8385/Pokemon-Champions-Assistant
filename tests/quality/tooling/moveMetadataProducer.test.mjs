import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createSsrServer } from '../../support/ssrServer.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const read = p => JSON.parse(readFileSync(path.join(root,p),'utf8'))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const script = path.join(root,'scripts/generators/build-champions-move-meta.mjs')
const source = read('src/canonical-data/champions/dexGameMoveIndex.json')
const generated = read('src/canonical-data/champions/championsLearnedMoveMeta.json')
const sourceOnlyEvidence = read('src/canonical-data/champions/championsMoveMetaSourceOnlyEvidence.json')
const reviewed = read('tests/fixtures/champions-reviewed-scalars/manifest.json').reviewedRows
const reviewedFields = new Map(reviewed.map(row => [`${row.name}.${row.field}`,row.value]))

test('reviewed Champions First Impression is 100 in generated metadata', () => {
  assert.equal(source['만나자마자'].id,660)
  assert.equal(generated['만나자마자'].power,100)
})

function guardedRun(args, directory) {

  const guard = path.join(directory,'no-network.mjs')
  writeFileSync(guard, "import net from 'node:net'; import http from 'node:http'; import https from 'node:https'; globalThis.fetch = () => { throw Error('HTTP forbidden') }; for (const module of [net,http,https]) { for (const method of ['connect','createConnection','request','get']) if (typeof module[method] === 'function') module[method] = () => { throw Error('HTTP forbidden') } }\n")
  return spawnSync(process.execPath,['--import',guard,script,...args],{cwd:root,encoding:'utf8'})
}

test('pinned IDs drive generated type while all 731 historical non-type fields and raw rows remain evidence', async () => {
  const evidence = readFileSync(path.join(root,'src/canonical-data/champions/championsMoveMetaLegacyEvidence.json'))
  assert.equal(sha(evidence),'183edc049bfaf73369301985b4e03b0b0da188e47e19f87acedb9727cc05ec35')
  assert.equal(sha(readFileSync(path.join(root,'src/canonical-data/champions/championsMoveMetaSourceOnlyEvidence.json'))),'15248ffe96e50502c70266a0b713d61c09be5d5ee3a85f402d6722ac7c045bd7')
  assert.equal(sourceOnlyEvidence.source.commit,'c58cd0e1c932dc9c8e89ddc14451a0a15051cec8')
  assert.equal(sourceOnlyEvidence.source.rawSha256,'60de666c5bfe80d2a8f72171d81594d3e039183b05b586c5062493ba6bef8ce6')
  const original = JSON.parse(evidence)
  assert.equal(Object.keys(source).length,520)
  assert.equal(new Set(Object.values(source).map(row=>row.id)).size,520)
  assert.equal(Object.keys(original).length,731)
  assert.equal(Object.keys(generated).length,742)
  const shared = Object.keys(source).filter(name=>Object.hasOwn(original,name))
  const historical = Object.keys(original).filter(name=>!Object.hasOwn(source,name))
  assert.equal(shared.length,509)
  assert.equal(historical.length,222)
  assert.deepEqual(new Set(Object.keys(generated)),new Set([...Object.keys(source),...historical]))
  for (const [name,record] of Object.entries(source)) {
    assert.equal(generated[name].type,record.type,name)
    if (original[name]) for (const [field,value] of Object.entries(original[name])) {
      if (field !== 'type') assert.deepEqual(generated[name][field],reviewedFields.get(`${name}.${field}`) ?? value,`${name}.${field}`)
    }
  }
  for (const name of historical) assert.deepEqual(generated[name],original[name],name)
  assert.deepEqual(generated['볼가득넣기'],{type:'normal',category:'status',power:null,accuracy:null,pp:null,priority:null})
  assert.equal(Object.keys(sourceOnlyEvidence.moves).length,10)
  for (const [name,row] of Object.entries(sourceOnlyEvidence.moves)) {
    assert.equal(source[name].id,Number(row.id),name)
    assert.deepEqual(generated[name],{
      type:source[name].type,
      category:['physical','special','status'][Number(row.category)],
      power:Number(row.power)||null,
      accuracy:Number(row.accuracy)>100?null:Number(row.accuracy),
      pp:Number(row.pp)||null,
      priority:Number(row.priority),
    },name)
  }
  assert.equal(original['성장'].type,'normal')
  assert.equal(original['집게덫'].type,'grass')
  assert.equal(generated['성장'].type,'grass')
  assert.equal(generated['집게덫'].type,'steel')
  const server=await createSsrServer({server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
  try {
    const [{getMoveMetadata},{getDexGameMoveIdentity},{MOVE_META_BY_NAME}]=await Promise.all([server.ssrLoadModule('/src/domain/champions/moveMetadata.ts'),server.ssrLoadModule('/src/domain/champions/dexGameMoveIndex.ts'),server.ssrLoadModule('/src/adapters/catalog/data.ts')])
    Object.assign(MOVE_META_BY_NAME,generated)
    for(const [name,record] of Object.entries(source)) {
      const runtime=getMoveMetadata(name)
      assert.equal(runtime.id,record.id,name)
      assert.equal(runtime.meta.type,generated[name].type,name)
      for(const [field,value] of Object.entries(generated[name])) if(field!=='type') assert.deepEqual(runtime.meta[field],value,`${name}.${field}`)
    }
    for(const name of historical) {
      const runtime=getMoveMetadata(name)
      assert.equal(runtime.id,getDexGameMoveIdentity(name)?.id??null,name)
      for(const [field,value] of Object.entries(original[name])) if(field!=='type') assert.deepEqual(runtime.meta[field],value,`${name}.${field}`)
    }
  } finally {await server.close()}
})

test('offline producer replays byte-identically, check is read-only and stale output fails without HTTP', () => {
  const dir=mkdtempSync(path.join(tmpdir(),'move-meta-producer-'))
  try {
    const output=path.join(dir,'metadata.json'),report=path.join(dir,'report.json')
    const args=['--offline','--output',output,'--report',report]
    let result=guardedRun(args,dir)
    assert.equal(result.status,0,result.stderr)
    const first=readFileSync(output),firstReport=readFileSync(report)
    assert.deepEqual(JSON.parse(first),generated)
    assert.deepEqual(JSON.parse(firstReport),read('reports/championsMoveMetaReport.json'))
    result=guardedRun([...args,'--check'],dir)
    assert.equal(result.status,0,result.stderr)
    assert.deepEqual(readFileSync(output),first)
    assert.deepEqual(readFileSync(report),firstReport)
    writeFileSync(output,'{"stale":true}\n')
    const stale=readFileSync(output)
    result=guardedRun([...args,'--check'],dir)
    assert.notEqual(result.status,0,'stale --check must fail')
    assert.deepEqual(readFileSync(output),stale,'--check must never write')
    assert.deepEqual(readFileSync(report),firstReport,'--check must never write report')
  } finally {rmSync(dir,{recursive:true,force:true})}
})
