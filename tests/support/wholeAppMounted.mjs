import { readFile, realpath } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { createSsrServer } from './ssrServer.mjs'

const repo = path.resolve(fileURLToPath(new URL('../..', import.meta.url)))
const appFile = path.join(repo, 'src/App.tsx')
const requireRepo = createRequire(path.join(repo, 'package.json'))
const loadRepo = name => import(pathToFileURL(requireRepo.resolve(name)).href)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

export async function withWholeAppMounted(run, { route = '#/party?my=4', persisted = null, verifiedWeightIds = [] } = {}) {
  const source = await readFile(appFile)
  const original = source.toString('utf8')
  const needle = '  return (\n    <div className="app-shell">'
  const observer = '  React.useLayoutEffect(() => { globalThis.__WHOLE_APP_MOUNT_OBSERVER__?.({ selectedMy, partyLength: party.length, party, view: mainSection, dexMoveLearnersStatus, dexSelectedMoveName, setter: setSelectedMy, setParty, selectPreset, selectedOpp, setSelectedOpp, opponents, calcMyMegaKey, calcOppMegaKey, setCalcMyMegaKey, setCalcOppMegaKey, selectedDamageMove, setSelectedDamageMove, calcHitCount, setCalcHitCount, singleSpeedAssumption, setSingleSpeedAssumption, singleSpeedOwnScarfChoice, setSingleSpeedOwnScarf, setActiveTab, setMainSection, setCalcSwapSides, calcSwapSides, activeDamageMove, activeDamageMoveHitOptions, singleSpeedIdentity, singleSpeedOwnIdentity, sampleForge, setSampleForge, selectSpecies, sampleDamageTargets, setSampleDamageTargets, calcWeather, setCalcWeather, calcTerrain, setCalcTerrain, calcDefenderDisguise, setCalcDefenderDisguise, showDefenderDisguiseToggle, sampleShowDefenderDisguiseToggle, doubleFriendGuardOpp, doubleFriendGuardAvailableOpp, setDoubleFriendGuardOpp }) })\n'
  if (original.split(needle).length !== 2 || original.includes('__WHOLE_APP_MOUNT_OBSERVER__')) throw Error('Actual App observer anchor invalid')
  const injected = original.replace(needle, observer + needle)
  if (injected.replace(observer, '') !== original) throw Error('App observer altered original bytes')
  const trace = { sourceSha256: sha(source), injectionCount: 0, commits: [], storageWrites: [], historyWrites: [], resources: [], readiness: null, dom: null }
  let latest, window, server, root
  const restore = []
  const globalProperty = (key, value) => {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    restore.push(() => prior ? Object.defineProperty(globalThis, key, prior) : Reflect.deleteProperty(globalThis, key))
  }
  const failures = []
  try {
    if (await realpath(repo) !== repo) throw Error('Repository realpath mismatch')
    const { Window } = await loadRepo('happy-dom')
    window = new Window({ url: `https://offline.invalid/${route}`, settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableJavaScriptEvaluation: true } })
    window.document.body.innerHTML = '<div id="root"></div>'
    if (persisted !== null) window.localStorage.setItem('pokemon-champions-assistant-demo:v1', JSON.stringify(persisted))
    for (const name of ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'Event', 'MouseEvent', 'getComputedStyle']) globalProperty(name, name === 'getComputedStyle' ? window.getComputedStyle.bind(window) : window[name])
    globalProperty('IS_REACT_ACT_ENVIRONMENT', true)
    const verifiedWeights = new Map()
    const weightSource = path.join(repo, 'tests/fixtures/pokeapi')
    if (verifiedWeightIds.length) {
      const provenance = JSON.parse(await readFile(path.join(weightSource, 'provenance.json'), 'utf8'))
      for (const id of verifiedWeightIds) {
        const entry = provenance.find(record => record.id === id)
        if (!entry || entry.url !== `https://pokeapi.co/api/v2/pokemon/${id}` || entry.status !== 200 || entry.file !== `pokemon-${id}.json`) throw Error(`Unverified weight provenance: ${id}`)
        const bytes = await readFile(path.join(weightSource, entry.file))
        const body = JSON.parse(bytes)
        if (bytes.length !== entry.bytes || sha(bytes) !== entry.sha256 || body.id !== id || !Number.isInteger(body.weight) || body.weight <= 0 || body.weight !== entry.weightHectograms) throw Error(`Weight source integrity mismatch: ${id}`)
        verifiedWeights.set(entry.url, bytes)
      }
    }
    const fixtureFetch = async input => {
      let url
      try { url = new URL(typeof input === 'string' ? input : input.url, window.location.href) }
      catch (error) { trace.resources.push({ kind: 'invalid-resource-url' }); throw error }
      const verifiedBytes = verifiedWeights.get(url.href)
      if (verifiedBytes) {
        trace.resources.push({ kind: 'verified-weight', url: url.href, bytes: verifiedBytes.length, sha256: sha(verifiedBytes) })
        return new Response(verifiedBytes, { status: 200, headers: { 'content-type': 'application/json' } })
      }
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/data/') || !url.pathname.endsWith('.json')) {
        const knownWeight = url.origin === 'https://pokeapi.co' && /^\/api\/v2\/pokemon\/(?:479|445)\/?$/.test(url.pathname)
        trace.resources.push({ kind: knownWeight ? 'denied-known-weight' : 'unexpected-external', url: `${url.origin}${url.pathname}` })
        throw Error('Offline resource denied')
      }
      let bytes
      try {
        const publicRoot = await realpath(path.join(repo, 'public'))
        const candidate = path.resolve(publicRoot, '.' + decodeURIComponent(url.pathname))
        if (!candidate.startsWith(publicRoot + path.sep)) throw Error('Outside actual public root')
        const resolved = await realpath(candidate)
        if (!resolved.startsWith(publicRoot + path.sep)) throw Error('Outside actual public root')
        bytes = await readFile(resolved)
      } catch (error) { trace.resources.push({ kind: 'unavailable-public-json', path: url.pathname }); throw error }
      trace.resources.push({ kind: 'actual-public-json', path: url.pathname, bytes: bytes.length, sha256: sha(bytes) })
      return new Response(bytes, { status: 200, headers: { 'content-type': 'application/json' } })
    }
    globalProperty('fetch', fixtureFetch)
    const windowFetch = Object.getOwnPropertyDescriptor(window, 'fetch')
    Object.defineProperty(window, 'fetch', { configurable: true, value: fixtureFetch })
    restore.push(() => windowFetch ? Object.defineProperty(window, 'fetch', windowFetch) : Reflect.deleteProperty(window, 'fetch'))
    const storage = window.localStorage
    const instanceDescriptor = Object.getOwnPropertyDescriptor(storage, 'setItem')
    const originalBoundSet = storage.setItem
    Object.defineProperty(storage, 'setItem', { configurable: true, writable: true, enumerable: instanceDescriptor?.enumerable ?? false, value(key, value) {
      const result = originalBoundSet(key, value)
      if (key === 'pokemon-champions-assistant-demo:v1') {
        const payload = JSON.parse(value)
        trace.storageWrites.push({ selectedMy: payload.selectedMy, partyLength: payload.party?.length, payload })
      }
      return result
    } })
    restore.push(() => { Object.defineProperty(storage, 'setItem', { configurable: true, writable: true, enumerable: instanceDescriptor?.enumerable ?? false, value: originalBoundSet }) })
    for (const method of ['replaceState', 'pushState']) {
      const originalMethod = window.history[method]
      window.history[method] = function(state, title, url) {
        const result = originalMethod.call(this, state, title, url)
        const parsed = new URL(window.location.hash.replace(/^#/, '') || '/', window.location.href)
        trace.historyWrites.push({ method, selectedMy: parsed.searchParams.get('my'), partyLength: latest?.partyLength, view: parsed.pathname, edit: parsed.searchParams.get('edit') })
        return result
      }
      restore.push(() => { window.history[method] = originalMethod })
    }
    globalProperty('__WHOLE_APP_MOUNT_OBSERVER__', projection => {
      latest = projection
      trace.commits.push({ selectedMy: projection.selectedMy, partyLength: projection.partyLength, view: projection.view, dexMoveLearnersStatus: projection.dexMoveLearnersStatus, dexSelectedMoveName: projection.dexSelectedMoveName, setter: projection.setter, sampleKey: projection.sampleForge.key, sampleDamageTargets: structuredClone(projection.sampleDamageTargets) })
    })
    server = await createSsrServer({ root: repo, plugins: [{ name: 'test-exact-App-layout-observer', enforce: 'pre', transform(code, id) {
      if (path.resolve(id.split('?')[0]) !== appFile) return null
      if (sha(Buffer.from(code)) !== trace.sourceSha256) throw Error('Vite App input differs from actual source bytes')
      if (++trace.injectionCount !== 1) throw Error('Actual App transformed more than once')
      return { code: injected, map: null }
    } }] })
    const { default: App } = await server.ssrLoadModule('/src/App.tsx')
    if (typeof App !== 'function' || trace.injectionCount !== 1) throw Error('Actual App not imported once')
    const React = (await loadRepo('react')).default
    const { createRoot } = await loadRepo('react-dom/client')
    const { act } = await loadRepo('react')
    root = createRoot(window.document.getElementById('root'))
    await act(async () => { root.render(React.createElement(App)) })
    const nav = window.document.querySelector('nav#primary-navigation')
    trace.dom = { shell: Boolean(window.document.querySelector('#root > .app-shell')), nav: Boolean(nav), links: nav?.querySelectorAll('a').length ?? 0, partyContext: Boolean(window.document.querySelector('.party-context-bar')) }
    if (!trace.dom.shell || !trace.dom.nav || !trace.commits.length) throw Error('Actual App mount absent')
    const catalog = await server.ssrLoadModule('/src/adapters/catalog/data.ts')
    const readiness = new Promise(resolve => {
      let done = false
      let unsubscribeDex = () => {}, unsubscribeUsage = () => {}
      const check = () => {
        if (done || !catalog.getDexDescriptionsReady() || !catalog.getUsageTopMovesSnapshot()) return
        done = true; unsubscribeDex(); unsubscribeUsage(); clearTimeout(deadline); resolve('ready')
      }
      unsubscribeDex = catalog.subscribeDexDescriptions(check)
      unsubscribeUsage = catalog.subscribeUsageTopMoves(check)
      const deadline = setTimeout(() => { if (done) return; done = true; unsubscribeDex(); unsubscribeUsage(); resolve('deadline') }, 12000)
      check()
    })
    await act(async () => { trace.readiness = await readiness })
    if (trace.readiness !== 'ready') throw Error('Required actual catalogs not ready')
    await run({ trace, window, get current() { return latest }, act })
  } catch (error) { failures.push(error) }
  finally {
    try { if (root) { const { act } = await loadRepo('react'); await act(async () => root.unmount()) } } catch (error) { failures.push(error) }
    try { if (server) await server.close() } catch (error) { failures.push(error) }
    try { if (window) await window.happyDOM.close() } catch (error) { failures.push(error) }
    if (trace.resources.some(({ kind }) => !['denied-known-weight', 'actual-public-json', 'verified-weight'].includes(kind))) failures.push(Error(`Unexpected/missing offline resource requested: ${JSON.stringify(trace.resources.filter(({ kind }) => !['denied-known-weight', 'actual-public-json', 'verified-weight'].includes(kind)))}`))
    while (restore.length) { try { restore.pop()() } catch (error) { failures.push(error) } }
    try { if (sha(await readFile(appFile)) !== trace.sourceSha256) failures.push(Error('Actual App source changed during mount')) } catch (error) { failures.push(error) }
  }
  if (failures.length === 1) throw failures[0]
  if (failures.length > 1) throw new AggregateError(failures, 'Whole App fixture and cleanup failed', { cause: failures[0] })
  return trace
}
