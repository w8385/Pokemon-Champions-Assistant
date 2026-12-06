import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { createSsrServer } from '../../support/ssrServer.mjs'

const slot = key => ({key, ability:'', item:'', picked:false, config:{nature:'hardy',scarf:false,speedStage:0}, evs:{hp:0,attack:0,defense:0,spAttack:0,spDefense:0,speed:0}, tuning:{magicNumber:0,maxValue:0}})
const party = key => [slot(key)]
const preset = (id,key,moves=[]) => ({id,label:id,party:party(key),lockedMovesBySlot:[moves]})
let server, usePartyWorkspace, initializeWorkspace, runGuardedOcrImport, createRoot, container, root, latest, domWindow
let createPersistenceController, STORAGE_KEY
const mount = async (initial, status = 'saved') => {
  const marks = []
  function Probe() { latest = usePartyWorkspace(initial, () => { if (status !== 'failed' && status !== 'read-failed') marks.push('saving') }); return null }
  await act(async () => { root = createRoot(container); root.render(React.createElement(Probe)) })
  return marks
}
test.before(async () => {
  domWindow = new Window({url:'http://localhost/'})
  globalThis.window = domWindow; globalThis.document = domWindow.document
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  ;({ createRoot } = await import('react-dom/client'))
  container = document.createElement('div'); document.body.append(container)
  server = await createSsrServer({server:{middlewareMode:true,hmr:false},appType:'custom',optimizeDeps:{noDiscovery:true,include:[]}})
  ;({usePartyWorkspace} = await server.ssrLoadModule('/src/features/party/usePartyWorkspace.ts'))
  ;({initializeWorkspace,runGuardedOcrImport} = await server.ssrLoadModule('/src/domain/party/partyWorkspace.ts'))
  ;({createPersistenceController,STORAGE_KEY} = await server.ssrLoadModule('/src/adapters/persistence/appV1.ts'))
})
test.after(async () => { await server?.close(); container?.remove(); await domWindow?.happyDOM?.cancelAsync?.() })
test.afterEach(async () => { if (root) await act(async () => {root.unmount()}); root = null })
test('mounted owner synchronously composes same-tick functional edits, moves and preset transitions', async () => {
  const a = preset('a','a',['A','','C','']), b = preset('b','b',['B'])
  const initial = initializeWorkspace({party:a.party,confirmedMovesByKey:{a:['A','','C','']},savedPartyPresets:[a,b],activePartyPresetId:'a'},party(''))
  const marks = await mount(initial)
  await act(async () => {
    latest.setParty(prev => prev.map(member => ({...member,item:'one'})))
    latest.setParty(prev => prev.map(member => ({...member,item:member.item+'-two'})))
    assert.equal(latest.workspaceRef.current.party[0].item,'one-two')
    latest.setConfirmedMovesByKey(prev => ({...prev,a:['N','','Z','']}))
    assert.equal(latest.workspaceRef.current.savedPartyPresets[0].lockedMovesBySlot[0][2],'Z')
    assert.equal(latest.workspaceSelectionRevision.current,0)
    latest.selectPreset('b')
    assert.equal(latest.workspaceSelectionRevision.current,1)
    latest.selectPreset('a')
    assert.equal(latest.workspaceSelectionRevision.current,2)
  })
  assert.equal(latest.workspace.party[0].item,'one-two')
  assert.deepEqual(latest.workspace.savedPartyPresets[1],b)
  assert.deepEqual(latest.workspace.confirmedMovesByKey.a,['N','','Z',''])
  assert.deepEqual(marks,['saving','saving','saving'])
})
test('mounted owner retains failed status, active deletion fallback and OCR revision stale guard', async () => {
  const a = preset('a','a'), b = preset('b','b')
  const initial = initializeWorkspace({party:a.party,savedPartyPresets:[a,b],activePartyPresetId:'a'},party(''))
  const marks = await mount(initial,'failed')
  let recognize
  const pending = runGuardedOcrImport({files:['image'],recognize:()=>new Promise(resolve=>{recognize=resolve}),parse:()=>[slot('c')],confirm:()=>true,
    isCurrent: (() => { const revision = latest.workspaceSelectionRevision.current, id = latest.workspaceRef.current.activePartyPresetId; return () => latest.workspaceSelectionRevision.current === revision && latest.workspaceRef.current.activePartyPresetId === id })(),
    apply:()=> latest.applyImportedBuild('a',party('c'),{})})
  await act(async () => {
    latest.selectPreset('b'); latest.selectPreset('a')
    latest.deletePreset('a', party(''), 'replacement')
    assert.equal(latest.workspaceRef.current.activePartyPresetId,'b')
    latest.importWorkspace(initial)
    assert.equal(latest.workspaceSelectionRevision.current,4)
  })
  recognize('ocr')
  assert.equal(await pending,'stale')
  assert.deepEqual(marks,[])
  assert.equal(latest.workspace.party[0].key,'a')
})
test('mounted preset commands retain blank/unknown fields, copy isolation and last-record fallback', async () => {
  const original = preset('a','a',['X','','Z',''])
  original.party[0].item = 'unknown raw item'
  original.party[0].picked = true
  await mount(initializeWorkspace({party:original.party,confirmedMovesByKey:{a:['X','','Z','']},savedPartyPresets:[original]},party('')),'read-failed')
  await act(async () => {
    latest.addPreset(preset('copy','copy',['Y']))
    latest.renamePreset('a','A ')
    latest.createPreset('new','New',party(''))
    latest.selectPreset('a')
  })
  assert.equal(latest.workspace.party[0].item,'unknown raw item')
  assert.equal(latest.workspace.party[0].picked,true)
  assert.deepEqual(latest.workspace.confirmedMovesByKey.a,['X','','Z',''])
  assert.equal(latest.workspace.savedPartyPresets.find(record=>record.id==='a').label,'A ')
  await act(async () => {
    latest.deletePreset('copy',party(''),'fallback')
    latest.deletePreset('new',party(''),'fallback')
    latest.deletePreset('a',party(''),'fallback')
  })
  assert.equal(latest.workspace.activePartyPresetId,'fallback')
  assert.equal(latest.workspace.savedPartyPresets.length,1)
  assert.equal(latest.workspace.party[0].key,'')
})

const appPersistenceStatements = () => {
  const source = ts.createSourceFile('App.tsx', readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const app = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'App')
  assert.ok(app?.body)
  const declarations = app.body.statements.filter(ts.isVariableStatement)
  const controller = declarations.find(node => node.declarationList.declarations.some(entry => ts.isArrayBindingPattern(entry.name) && entry.name.elements[0]?.getText(source) === 'persistenceController'))
  const status = declarations.find(node => node.declarationList.declarations.some(entry => entry.name.getText(source) === 'persistenceStatus'))
  const workspace = declarations.find(node => node.declarationList.declarations.some(entry => entry.initializer && ts.isCallExpression(entry.initializer) && entry.initializer.expression.getText(source) === 'usePartyWorkspace'))
  assert.ok(controller && status && workspace)
  return { source, controller, status, workspace }
}

test('App persistence state declaration precedes the party owner callback capture', () => {
  const { source, controller, status, workspace } = appPersistenceStatements()
  assert.ok(controller.getStart(source) < status.getStart(source))
  assert.ok(status.getStart(source) < workspace.getStart(source), 'persistenceStatus must be declared before callback capture')
  assert.match(controller.getText(source), /createPersistenceController\(\(\) => window\.localStorage, STORAGE_KEY, persistedRead\.error\)/)
  assert.match(status.getText(source), /React\.useSyncExternalStore\(persistenceController\.subscribe, persistenceController\.getSnapshot, persistenceController\.getServerSnapshot\)/)
  assert.match(workspace.getText(source), /persistenceStatus !== 'failed' && persistenceStatus !== 'read-failed'/)
})

test('App owner initializer and callback preserve saving and recovery on real party edits', async () => {
  const { source, controller, status, workspace } = appPersistenceStatements()
  const body = `${controller.getText(source)}\n${status.getText(source)}\n${workspace.getText(source)}\nsetLatest({ status: persistenceStatus, controller: persistenceController, setParty, setConfirmedMovesByKey }); return null`
  const compiled = ts.transpileModule(`function Probe({ persistedRead, initialWorkspace }) { ${body} }`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const Probe = new Function('React', 'usePartyWorkspace', 'createPersistenceController', 'STORAGE_KEY', 'setLatest', `${compiled} return Probe`)(React, usePartyWorkspace, createPersistenceController, STORAGE_KEY, value => { latest = value })
  const initialWorkspace = initializeWorkspace({party:party('a')},party(''))
  await act(async () => { root = createRoot(container); root.render(React.createElement(Probe, { persistedRead: { error: false }, initialWorkspace })) })
  assert.equal(latest.status, 'saving')
  await act(async () => { latest.controller.persist({party: initialWorkspace.party}) })
  assert.equal(latest.status, 'saved')
  await act(async () => { latest.setParty(previous => previous) })
  assert.equal(latest.status, 'saving')
  await act(async () => { latest.controller.persist({bad:1n}) })
  await act(async () => { latest.setConfirmedMovesByKey(previous => previous) })
  assert.equal(latest.status, 'failed')
  await act(async () => { root.unmount(); root = createRoot(container); root.render(React.createElement(Probe, { persistedRead: { error: true }, initialWorkspace })) })
  assert.equal(latest.status, 'read-failed')
  await act(async () => { latest.setParty(previous => previous) })
  assert.equal(latest.status, 'read-failed')
})

test('App persistence effect writes through real I/O owner without React status setter and keeps recovery gates', () => {
  const text = readFileSync(new URL('../../../src/App.tsx', import.meta.url),'utf8')
  const start = text.indexOf('React.useEffect(() => {\n    if (typeof window === \'undefined\' || !allowRecoveryWrite) return\n    const payload: PersistedState = {')
  assert.ok(start > 0)
  const end = text.indexOf('\n  }, [persistenceController, allowRecoveryWrite, retryPersistence,',start)
  assert.ok(end > start)
  const effect = text.slice(start,end)
  assert.match(effect,/persistenceController\.persist\(payload\)/)
  assert.doesNotMatch(effect,/setPersistenceStatus/)
  assert.match(text,/onRetrySave=\{\(\) => \{ persistenceController\.markPendingWrite\(\); setRetryPersistence\(value => value \+ 1\) \}\}/)
  assert.match(text,/onApproveOverwrite=\{\(\) => \{ if \(window\.confirm\([^\n]+\)\) \{ persistenceController\.markPendingWrite\(\); setAllowRecoveryWrite\(true\) \} \}\}/)
})

test('mounted party edits persist via real controller and read failure needs approval before writes', async () => {
  const writes = [], initial = initializeWorkspace({party:party('a')},party(''))
  let blocked = false
  const storage = {setItem(key,raw) { if (blocked) throw Error('quota'); writes.push([key,raw]) }}
  function Probe({readFailed}) {
    const [controller] = React.useState(() => createPersistenceController(() => storage,STORAGE_KEY,readFailed))
    const status = React.useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getServerSnapshot)
    const [allowRecoveryWrite,setAllowRecoveryWrite] = React.useState(!readFailed)
    const [retry,setRetry] = React.useState(0)
    const {workspace,setParty} = usePartyWorkspace(initial,() => { if (status !== 'failed' && status !== 'read-failed') controller.markPendingWrite() })
    React.useEffect(() => { if (!allowRecoveryWrite) return; controller.persist({party:workspace.party}) },[controller,allowRecoveryWrite,retry,workspace.party])
    latest = {controller,status,setParty,retry:() => {controller.markPendingWrite();setRetry(n=>n+1)},approve:() => {controller.markPendingWrite();setAllowRecoveryWrite(true)}}
    return null
  }
  await act(async () => {root=createRoot(container);root.render(React.createElement(Probe,{readFailed:false}))})
  assert.equal(latest.status,'saved')
  await act(async () => {latest.setParty(previous=>previous.map(member=>({...member,item:'edited'})));assert.equal(latest.controller.getSnapshot(),'saving')})
  assert.equal(latest.status,'saved')
  assert.equal(JSON.parse(writes.at(-1)[1]).party[0].item,'edited')
  blocked=true
  await act(async () => {latest.setParty(previous=>previous.map(member=>({...member,item:'failed'})))})
  assert.equal(latest.status,'failed')
  await act(async () => {latest.setParty(previous=>previous.map(member=>({...member,item:'still failed'})));assert.equal(latest.controller.getSnapshot(),'failed')})
  assert.equal(latest.status,'failed')
  blocked=false
  await act(async () => {latest.retry()})
  assert.equal(latest.status,'saved')
  await act(async () => {root.unmount();root=createRoot(container);root.render(React.createElement(Probe,{readFailed:true}))})
  const before = writes.length
  assert.equal(latest.status,'read-failed')
  await act(async () => {latest.setParty(previous=>previous.map(member=>({...member,item:'held'})))})
  assert.equal(writes.length,before)
  assert.equal(latest.status,'read-failed')
  await act(async () => {latest.approve()})
  assert.equal(writes.length,before+1)
  assert.equal(latest.status,'saved')
})
