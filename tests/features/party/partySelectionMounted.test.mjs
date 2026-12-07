import test from 'node:test'
import assert from 'node:assert/strict'
import { Storage } from 'happy-dom'
import { withWholeAppMounted } from '../../support/wholeAppMounted.mjs'

test('actual App shrink never commits or persists an out-of-range selected party slot', async () => {
  await withWholeAppMounted(async (scope) => {
    const { trace, act } = scope
    assert.equal(scope.current.partyLength, 6)
    assert.equal(scope.current.selectedMy, 4)
    const firstCommit = trace.commits.length
    const firstWrite = trace.storageWrites.length
    const firstHistory = trace.historyWrites.length
    const initialParty = scope.current.party
    const nativeSetter = scope.current.setter
    await act(async () => { scope.current.setParty(previous => previous.slice(0, 2)) })
    const commits = trace.commits.slice(firstCommit)
    const writes = trace.storageWrites.slice(firstWrite)
    assert.ok(commits.length > 0 && writes.length > 0, 'real App transition and persistence must run')
    assert.ok(commits.every(({ selectedMy, partyLength }) => Number.isInteger(selectedMy) && selectedMy >= 0 && selectedMy < partyLength), JSON.stringify(commits))
    assert.ok(writes.every(({ selectedMy, partyLength }) => Number.isInteger(selectedMy) && selectedMy >= 0 && selectedMy < partyLength), JSON.stringify(writes.map(({ selectedMy, partyLength }) => [partyLength, selectedMy])))
    const history = trace.historyWrites.slice(firstHistory)
    assert.ok(history.length > 0, 'real App route synchronization must run')
    assert.ok(history.every(({ selectedMy, partyLength }) => selectedMy !== null && Number.isInteger(Number(selectedMy)) && Number(selectedMy) >= 0 && Number(selectedMy) < partyLength), 'shrink must write only a valid party index')
    assert.equal(new URL(scope.window.location.hash.slice(1), scope.window.location.href).searchParams.get('my'), '0')
    assert.equal(trace.commits.at(-1).selectedMy, 0)
    assert.equal(trace.storageWrites.at(-1).selectedMy, 0)
    assert.deepEqual(scope.current.party, initialParty.slice(0, 2))
    assert.deepEqual(trace.storageWrites.at(-1).payload.party, initialParty.slice(0, 2))
    assert.strictEqual(scope.current.setter, nativeSetter, 'the actual native Dispatch identity survives party shrink')
    await act(async () => { scope.current.setParty(initialParty) })
    assert.equal(scope.current.selectedMy, 0, 'growing does not resurrect a stale selection')
    assert.strictEqual(scope.current.setter, nativeSetter)
    await act(async () => { nativeSetter(previous => previous + 1) })
    assert.equal(scope.current.selectedMy, 1, 'functional native Dispatch is retained')
    await act(async () => { scope.current.setParty(previous => previous.slice(0, 2)) })
    await act(async () => { scope.current.setParty(initialParty) })
    assert.equal(scope.current.selectedMy, 1, 'A→B→A keeps a valid selection and does not reset it')
    assert.strictEqual(scope.current.setter, nativeSetter)
  })
})

test('actual App cold URL selection wins stored selection, including URL zero', async () => {
  let seed
  await withWholeAppMounted(async ({ trace }) => { seed = trace.storageWrites.at(-1).payload })
  assert.equal(seed.party.length, 6)
  await withWholeAppMounted(async ({ current }) => {
    assert.equal(current.selectedMy, 0)
  }, { route: '#/party?my=0', persisted: { ...seed, selectedMy: 2 } })
  await withWholeAppMounted(async ({ current }) => {
    assert.equal(current.selectedMy, 2)
  }, { route: '#/party', persisted: { ...seed, selectedMy: 2 } })
})

test('whole App storage observer captures real root writes after seeded and unseeded mounts', async () => {
  const key = 'pokemon-champions-assistant-demo:v1'
  const prototypeSetItem = Storage.prototype.setItem
  for (const persisted of [{}, null]) {
    await withWholeAppMounted(async (scope) => {
      const { trace, window, act } = scope
      const storage = window.localStorage
      assert.strictEqual(Object.getPrototypeOf(storage).setItem, prototypeSetItem, 'observation never patches the shared prototype before the callback')
      assert.ok(scope.current.partyLength > 1, 'real party has another selectable slot')
      const before = trace.storageWrites.length
      const selected = scope.current.selectedMy === 1 ? 0 : 1
      await act(async () => { scope.current.setter(selected) })
      assert.equal(scope.current.selectedMy, selected)
      const actualRaw = storage.getItem(key)
      assert.ok(actualRaw, 'actual storage contains the App payload')
      const actualSaved = JSON.parse(actualRaw)
      assert.ok(Object.keys(actualSaved).length >= 80, 'actual App payload has its full persisted shape')
      assert.equal(actualSaved.selectedMy, selected)
      assert.ok(trace.storageWrites.length > before, 'observe the root write, not the seed setup write')
      assert.deepEqual(trace.storageWrites.at(-1).payload, actualSaved)
      assert.strictEqual(Object.getPrototypeOf(storage).setItem, prototypeSetItem, 'never patch the shared prototype')
    }, { persisted })
    assert.strictEqual(Storage.prototype.setItem, prototypeSetItem, 'peer Storage instances keep their original method after cleanup')
  }
})

test('actual App popstate and hashchange restore selection and retain matching edit route', async () => {
  await withWholeAppMounted(async (scope) => {
    const { window, act, trace } = scope
    for (const event of ['popstate', 'hashchange']) {
      await act(async () => {
        window.history.replaceState(window.history.state, '', '#/party?my=2&edit=2')
        window.dispatchEvent(new window.Event(event))
      })
      assert.equal(scope.current.selectedMy, 2)
      assert.equal(new URL(window.location.hash.slice(1), window.location.href).searchParams.get('edit'), '2')
    }
    assert.ok(trace.historyWrites.some(({ selectedMy, edit }) => selectedMy === '2' && edit === '2'))
  })
})

test('actual shared index decoder retains numeric coercion and bounds', async () => {
  const { createSsrServer } = await import('../../support/ssrServer.mjs')
  const server = await createSsrServer()
  try {
    const { sanitizeSelectedIndex } = await server.ssrLoadModule('/src/shared/input/selectedIndex.ts')
    for (const [value, length, expected] of [[null, 6, 0], [undefined, 6, 0], ['', 6, 0], ['2', 6, 2], [2, 6, 2], [-0, 6, -0], [NaN, 6, 0], [4, 2, 0], [-1, 6, 0], [1.5, 6, 0], [0, 0, 0]]) {
      assert.equal(sanitizeSelectedIndex(value, length), expected)
    }
  } finally { await server.close() }
})

test('whole App fixture preserves a falsy callback rejection and restores global descriptors', async () => {
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'Event', 'MouseEvent', 'getComputedStyle', 'fetch', 'IS_REACT_ACT_ENVIRONMENT', '__WHOLE_APP_MOUNT_OBSERVER__']
  const before = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  let caught = false
  let reason = Symbol('not caught')
  try { await withWholeAppMounted(async () => { throw undefined }) }
  catch (error) { caught = true; reason = error }
  assert.equal(caught, true, 'reject even when the original failure is undefined')
  assert.equal(reason, undefined)
  for (const [key, descriptor] of before) assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, key), descriptor, `restore ${key}`)
})

test('whole App fixture rejects an unavailable resource even when its caller catches the fetch error', async () => {
  await assert.rejects(withWholeAppMounted(async ({ window }) => {
    let caught = false
    try { await window.fetch('/data/%2e%2e%2f%2e%2e%2foutside.json') }
    catch (error) { caught = true; assert.match(error.message, /Outside actual public root/) }
    assert.equal(caught, true)
  }), /Unexpected\/missing offline resource requested/)
})
