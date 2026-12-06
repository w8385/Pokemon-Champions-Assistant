import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSsrServer } from '../../support/ssrServer.mjs'

let server, io
const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')
test.before(async () => {
  server = await createSsrServer({server:{middlewareMode:true,hmr:false},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}})
  io = await server.ssrLoadModule('/src/adapters/persistence/appV1.ts')
})
test.after(async () => { await server?.close() })

test('single main-v1 owner is imported by the real App and party domain is I/O-free', () => {
  const app = source('../../../src/App.tsx'), party = source('../../../src/domain/party/partyWorkspace.ts'), adapter = source('../../../src/adapters/persistence/appV1.ts')
  assert.equal(io.STORAGE_KEY,'pokemon-champions-assistant-demo:v1')
  assert.match(app,/import \{ STORAGE_KEY, loadPersistedState, createPersistenceController \} from '\.\/adapters\/persistence\/appV1'/)
  assert.match(app,/loadPersistedState\(\)/)
  assert.match(app,/persistenceController\.persist\(payload\)/)
  assert.match(adapter,/persistWorkspace\(storage, key, payload\)/)
  assert.doesNotMatch(app,/\b(?:const STORAGE_KEY|function loadPersistedState)\b/)
  assert.doesNotMatch(party,/\b(?:persistWorkspace|localStorage|\bStorage\b)\b/)
  assert.equal((adapter.match(/pokemon-champions-assistant-demo:v1/g) ?? []).length,1)
})

test('reader accepts absent, empty and arbitrary object without migration, rejects invalid JSON and non-object roots', () => {
  // Browser global is installed only for the scope of each case, then restored.
  const prior = globalThis.window
  try {
    for (const raw of [null, '']) {
      globalThis.window = {localStorage:{getItem:key => { assert.equal(key,io.STORAGE_KEY); return raw }}}
      assert.deepEqual(io.loadPersistedState(),{value:null,error:false})
    }
    for (const raw of ['{', 'null','[]','42','"text"','true']) {
      globalThis.window = {localStorage:{getItem:()=>raw}}
      assert.deepEqual(io.loadPersistedState(),{value:null,error:true},raw)
    }
    const raw = '{"unknown":{"item":"무명", "moves":["A","","C",""]},"blank":"","picked":false}'
    globalThis.window = {localStorage:{getItem:()=>raw}}
    assert.deepEqual(io.loadPersistedState(),{value:JSON.parse(raw),error:false})
    globalThis.window = {get localStorage(){throw Error('denied')}}
    assert.deepEqual(io.loadPersistedState(),{value:null,error:true})
    globalThis.window = {localStorage:{getItem(){throw Error('denied')}}}
    assert.deepEqual(io.loadPersistedState(),{value:null,error:true})
    delete globalThis.window
    assert.deepEqual(io.loadPersistedState(),{value:null,error:false})
  } finally { if (prior === undefined) delete globalThis.window; else globalThis.window = prior }
})

test('writer preserves exact key/serialization order and catches direct/factory/getter/JSON errors', () => {
  const payload = {party:[{picked:false,item:'?',moves:['A','','C','']}],unknown:{x:1},blank:''}
  let saved
  assert.equal(io.persistWorkspace({setItem(key,raw){saved=[key,raw]}},io.STORAGE_KEY,payload),true)
  assert.deepEqual(saved,[io.STORAGE_KEY,JSON.stringify(payload)])
  assert.equal(io.persistWorkspace(()=>({setItem(key,raw){saved=[key,raw]}}),io.STORAGE_KEY,payload),true)
  assert.deepEqual(saved,[io.STORAGE_KEY,JSON.stringify(payload)])
  assert.equal(io.persistWorkspace({setItem(){throw Error('quota')}},io.STORAGE_KEY,payload),false)
  assert.equal(io.persistWorkspace(()=>{throw Error('factory denied')},io.STORAGE_KEY,payload),false)
  assert.equal(io.persistWorkspace({get setItem(){throw Error('getter denied')}},io.STORAGE_KEY,payload),false)
  assert.equal(io.persistWorkspace({setItem(){throw Error('must not set')}},io.STORAGE_KEY,{bad:1n}),false)
  assert.equal(io.persistWorkspace({setItem(){throw Error('must not set')}},io.STORAGE_KEY,{toJSON(){throw Error('serialize denied')}}),false)
})

test('per-instance controller owns actual I/O outcomes, dedupes snapshots and unsubscribes', () => {
  const writes = [], payload = {party:[{item:'?',picked:false}],blank:''}
  const one = io.createPersistenceController(() => ({setItem:(key,raw) => writes.push([key,raw])}),io.STORAGE_KEY,false)
  const two = io.createPersistenceController(() => ({setItem(){throw Error('quota')}}),io.STORAGE_KEY,true)
  const seen = [], unsubscribe = one.subscribe(() => seen.push(one.getSnapshot()))
  assert.equal(one.getSnapshot(),'saving')
  assert.equal(one.getServerSnapshot(),'saving')
  assert.equal(two.getSnapshot(),'read-failed')
  assert.equal(two.getServerSnapshot(),'saving')
  assert.equal(one.persist(payload),true)
  assert.deepEqual(writes,[[io.STORAGE_KEY,JSON.stringify(payload)]])
  assert.equal(one.getSnapshot(),'saved')
  one.markPendingWrite()
  one.markPendingWrite()
  assert.deepEqual(seen,['saved','saving'])
  unsubscribe()
  assert.equal(one.persist(payload),true)
  assert.deepEqual(seen,['saved','saving'])
  assert.equal(two.persist(payload),false)
  assert.equal(two.getSnapshot(),'failed')
  assert.equal(one.getSnapshot(),'saved')
})

test('controller reports subscriber faults and completes successful write with finite reentrant publication', () => {
  const writes = [], reports = [], originalError = console.error
  const controller = io.createPersistenceController(() => ({setItem:(key, raw) => writes.push([key, raw])}), io.STORAGE_KEY, false)
  const calls = []
  console.error = (...args) => reports.push(args)
  try {
    const failure = Error('listener failure')
    controller.subscribe(() => {
      calls.push('bad')
      controller.subscribe(() => calls.push('added during publication'))
      stopRemoved()
      assert.equal(controller.getSnapshot(), 'saved') // state assigned before callbacks
      throw failure
    })
    const stopRemoved = controller.subscribe(() => calls.push('removed during publication'))
    const stopGood = controller.subscribe(() => calls.push(controller.getSnapshot()))
    assert.equal(controller.persist({ party: [] }), true)
    assert.deepEqual(writes, [[io.STORAGE_KEY, '{"party":[]}']])
    assert.equal(controller.getSnapshot(), 'saved')
    assert.deepEqual(calls, ['bad', 'saved'])
    assert.equal(reports.length, 1)
    assert.match(String(reports[0][0]), /persistence.*listener/i)
    assert.strictEqual(reports[0][1], failure)
    stopGood()
    assert.equal(controller.persist({ party: [] }), true)
    assert.deepEqual(calls, ['bad', 'saved'], 'unchanged snapshot does not republish')
  } finally { console.error = originalError }
})

test('controller catches denied getter and serialization without phantom success or writes', () => {
  let calls = 0
  const denied = io.createPersistenceController(() => { throw Error('denied') },io.STORAGE_KEY,true)
  assert.equal(denied.getSnapshot(),'read-failed')
  assert.equal(denied.persist({party:[]}),false)
  assert.equal(denied.getSnapshot(),'failed')
  const serialization = io.createPersistenceController(() => ({setItem(){calls++}}),io.STORAGE_KEY,false)
  assert.equal(serialization.persist({party:1n}),false)
  assert.equal(serialization.getSnapshot(),'failed')
  assert.equal(calls,0)
})
