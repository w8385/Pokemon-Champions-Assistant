import test from 'node:test'
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { Window } from 'happy-dom'
import { createSsrServer } from '../../support/ssrServer.mjs'

const browser = new Window({ url: 'http://localhost/#/damage' })
const globals = ['window', 'document', 'localStorage', 'HTMLElement', 'IS_REACT_ACT_ENVIRONMENT']
const previous = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
Object.assign(globalThis, {
  window: browser,
  document: browser.document,
  localStorage: browser.localStorage,
  HTMLElement: browser.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
})
let createRoot, server, quickSide, useQuickDamageState, loadFormLearnset, loadMoveMetaByName
async function cleanup() {
  try { await server?.close() }
  finally {
    try { await browser.happyDOM.abort() }
    finally {
      try { browser.close() }
      finally {
        for (const [key, descriptor] of previous) {
          if (descriptor) Object.defineProperty(globalThis, key, descriptor)
          else delete globalThis[key]
        }
      }
    }
  }
}
try {
  ;({ createRoot } = await import('react-dom/client'))
  server = await createSsrServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, logLevel: 'silent' })
  const modules = await Promise.all([
    '/src/App.tsx',
    '/src/features/damage/quickModel.ts',
    '/src/features/damage/useQuickDamageState.ts',
  ].map(path => server.ssrLoadModule(path)))
  ;({ quickSide, useQuickDamageState } = Object.assign({}, ...modules))
  ;({ loadFormLearnset } = await server.ssrLoadModule('/src/domain/champions/sharedLearnsets.ts'))
  ;({ loadMoveMetaByName } = await server.ssrLoadModule('/src/adapters/catalog/data.ts'))
} catch (error) {
  try { await cleanup() }
  catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Quick fixture setup and cleanup failed', { cause: cleanupError }) }
  throw error
}
test.before(async () => {
  await Promise.all([loadFormLearnset('starmie'), loadFormLearnset('pelipper'), loadMoveMetaByName()])
})
test.after(cleanup)

const side = (key, moves) => quickSide({ key, moves })
async function mount(attackerMoves, defenderMoves) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const commits = []
  let current
  function Probe() {
    current = useQuickDamageState({
      language: 'ko', comparisonMode: true, comparisonSlots: [0, 0],
      initialSides: [side('starmie', attackerMoves), side('pelipper', defenderMoves)],
    })
    React.useLayoutEffect(() => {
      const { attacker, defender, selected } = current.model
      commits.push({ selected, attacker: [...attacker.moves], defender: [...defender.moves] })
    })
    return null
  }
  await act(async () => root.render(React.createElement(Probe)))
  return {
    get commands() { return current.commands },
    commits,
    async change(command) {
      commits.length = 0
      await act(async () => command(current.commands))
      assert.ok(commits.length, 'action committed at least one layout')
      return commits
    },
    async close() {
      await act(async () => root.unmount())
      host.remove()
      localStorage.clear()
    },
  }
}
function assertEveryCommit(commits, expected) {
  for (const [number, commit] of commits.entries()) {
    const { selected, attacker, defender } = commit
    assert.deepEqual(selected, expected, `commit ${number}: ${JSON.stringify(commit)}`)
    assert.ok((selected.side === 'attacker' ? attacker : defender)[selected.index] ||
      (attacker.every(move => !move) && defender.every(move => !move) && selected.side === 'attacker' && selected.index === 0),
    `commit ${number} must not point at a blank slot`)
  }
}

test('removing a selected nonzero attacker move recovers on the first committed layout', async () => {
  const view = await mount(['첫기술', '', '선택기술', ''], ['', '상대기술', '', ''])
  try {
    await view.change(({ setSelected }) => setSelected({ side: 'attacker', index: 2 }))
    assertEveryCommit(await view.change(({ setAttacker }) => setAttacker(prev => ({ ...prev, moves: ['첫기술', '', '', ''] }))), { side: 'attacker', index: 0 })
  } finally { await view.close() }
})

test('removing a defender move falls back to its same side before the attacker', async () => {
  const view = await mount(['공격', '', '', ''], ['', '첫상대', '', '선택상대'])
  try {
    await view.change(({ setSelected }) => setSelected({ side: 'defender', index: 3 }))
    assertEveryCommit(await view.change(({ setDefender }) => setDefender(prev => ({ ...prev, moves: ['', '첫상대', '', ''] }))), { side: 'defender', index: 1 })
  } finally { await view.close() }
})

test('empty preferred side switches to the first truthy opposite slot with gaps', async () => {
  const view = await mount(['', '', '공격', ''], ['', '선택상대', '', ''])
  try {
    await view.change(({ setSelected }) => setSelected({ side: 'defender', index: 1 }))
    assertEveryCommit(await view.change(({ setDefender }) => setDefender(prev => ({ ...prev, moves: ['', '', '', ''] }))), { side: 'attacker', index: 2 })
  } finally { await view.close() }
})

test('empty attacker switches to the first truthy defender slot', async () => {
  const view = await mount(['', '선택기술', '', ''], ['', '', '', '상대기술'])
  try {
    await view.change(({ setSelected }) => setSelected({ side: 'attacker', index: 1 }))
    assertEveryCommit(await view.change(({ setAttacker }) => setAttacker(prev => ({ ...prev, moves: ['', '', '', ''] }))), { side: 'defender', index: 3 })
  } finally { await view.close() }
})

test('valid selected slot, including whitespace and unknown truthy moves, is retained', async () => {
  const view = await mount(['첫기술', '', '미등록기술', ''], ['', '', '', ''])
  try {
    assertEveryCommit(await view.change(({ setSelected }) => setSelected({ side: 'attacker', index: 2 })), { side: 'attacker', index: 2 })
    assertEveryCommit(await view.change(({ setAttacker }) => setAttacker(prev => ({ ...prev, moves: ['첫기술', '', ' ', ''] }))), { side: 'attacker', index: 2 })
  } finally { await view.close() }
})

test('out-of-range selection recovers through four-slot gaps without a blank commit', async () => {
  const view = await mount(['', '', '', '마지막'], ['', '', '', ''])
  try {
    assertEveryCommit(await view.change(({ setSelected }) => setSelected({ side: 'attacker', index: 9 })), { side: 'attacker', index: 3 })
  } finally { await view.close() }
})

test('all empty stays at attacker zero and native setter identity stays stable', async () => {
  const view = await mount(['', '', '', ''], ['', '상대', '', ''])
  try {
    const setter = view.commands.setSelected
    await view.change(({ setSelected }) => setSelected({ side: 'defender', index: 1 }))
    const commits = await view.change(({ setDefender }) => setDefender(prev => ({ ...prev, moves: ['', '', '', ''] })))
    assertEveryCommit(commits, { side: 'attacker', index: 0 })
    assert.equal(view.commands.setSelected, setter)
    assertEveryCommit(await view.change(({ setAttacker }) => setAttacker(prev => ({ ...prev, moves: ['', '', '', ''] }))), { side: 'attacker', index: 0 })
    assert.equal(view.commands.setSelected, setter)
  } finally { await view.close() }
})
