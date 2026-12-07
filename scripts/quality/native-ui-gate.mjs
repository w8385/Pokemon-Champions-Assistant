import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { readFile, mkdtemp, rm, open, mkdir, lstat, realpath } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { spawn, execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, extname, isAbsolute } from 'node:path'
import chromePin from './chrome-pin.json' with { type: 'json' }
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const routes = [
  { id: 'party', hash: '#/party', selectors: ['#root', '.manage-entry-grid', '.party-member-card'], control: '#party-species-0', input: 'Pika' },
  { id: 'matchup', hash: '#/single?tab=party', selectors: ['#root', '.quick-damage.single-workspace', '.unified-pair-pickers', '.quick-speed-comparison-card', '.quick-sides'], control: '.quick-damage .quick-check input[type="checkbox"]', action: 'checkbox' },
  { id: 'calculator', hash: '#/damage', selectors: ['#root', '.quick-damage:not(.single-workspace)', '.quick-speed-comparison-card', '.quick-sides'], control: '.quick-damage .quick-check input[type="checkbox"]', action: 'checkbox' },
  { id: 'sample-builder', hash: '#/sample-builder', selectors: ['#root', '#sample-builder-section', '#sample-builder-card', '#sample-builder-card .quick-compact-stat-editor', '#sample-moves-card', '#sample-moves-card .move-slots-editor'], control: '.sample-builder-label-input', input: 'Native gate sample' },
]
const viewports = [{ id: 'desktop', width: 1440, height: 2200 }, { id: 'mobile', width: 390, height: 2200 }]

export function validateCase(m) {
  const bad = []
  if (!m.ready || !(m.hash === m.expectedHash || m.hash?.startsWith(`${m.expectedHash}${m.expectedHash.includes('?') ? '&' : '?'}`))) bad.push('route')
  if (!m.textLength || !m.semantic || m.missingSelectors?.length) bad.push('selectors')
  if (m.viewportWidth !== m.requestedWidth) bad.push('viewport')
  if (m.scrollWidth > m.clientWidth) bad.push('overflow')
  if (m.runtimeErrors?.length || m.consoleErrors?.length) bad.push('runtime')
  if (m.failedAssets?.length) bad.push('assets')
  if (m.unknownRequests?.length) bad.push('network')
  if (!m.interaction) bad.push('interaction')
  return bad
}

export function validateReport(report) {
  const bad = []
  const expected = new Set(routes.flatMap(route => viewports.map(viewport => `${route.id}/${viewport.id}`)))
  const observed = report.routes || []
  if (observed.length !== 8 || new Set(observed.map(row => `${row.id}/${row.viewport}`)).size !== 8 || observed.some(row => !expected.has(`${row.id}/${row.viewport}`))) bad.push('eight unique route/viewport observations required')
  for (const row of observed) {
    const errors = row.result ? validateCase(row.result) : ['missing result']
    if (errors.length || JSON.stringify(row.errors) !== JSON.stringify(errors)) bad.push(`${row.id}/${row.viewport}: ${errors.join(',') || 'stored errors disagree'}`)
    if (row.screenshot !== `evidence/${row.id}-${row.viewport}.png` || !/^[a-f0-9]{64}$/.test(row.screenshotSha256 || '') || !(row.screenshotBytes > 24) || row.screenshotDimensions?.[0] !== viewports.find(v => v.id === row.viewport)?.width || row.screenshotDimensions?.[1] !== 2200) bad.push(`${row.id}/${row.viewport}: screenshot evidence`)
  }
  const controls = ['route', 'selector', 'overflow', 'window-error', 'local-asset']
  if (report.negativeControls?.length !== 5 || new Set(report.negativeControls.map(c => c.name)).size !== 5) bad.push('five negative controls required')
  for (const name of controls) {
    const control = report.negativeControls?.find(c => c.name === name)
    if (!control?.pass || !control.observedFailures?.includes(control.expectedFailure)) bad.push(`negative control ${name}`)
  }
  if (report.unknownRequests?.length) bad.push('unknown requests')
  if (!report.replayedResources?.some(resource => resource.phase === 'positive')) bad.push('positive resource replay evidence required')
  if (!report.cleanup) bad.push('cleanup incomplete')
  if (report.browserExit?.code !== 0 || report.browserExit?.signal !== null) bad.push('clean browser process exit required')
  return bad
}

export function validateFixture(url, entry, bytes) {
  const json = /^https:\/\/pokeapi\.co\/api\/v2\/pokemon\/(445|479)$/.test(url)
  const png = /^https:\/\/(?:raw\.githubusercontent\.com\/PokeAPI\/sprites\/master\/sprites\/pokemon\/other\/official-artwork\/[0-9]+|www\.serebii\.net\/pokemonhome\/pokemon\/small\/[0-9]+(?:-m)?)\.png$/.test(url)
  const ext = json ? 'json' : 'png'
  if ((!json && !png) || entry.sourceUrl !== url || entry.sourceStatus !== 200 || entry.mime !== (json ? 'application/json' : 'image/png') || !/^[a-f0-9]{64}$/.test(entry.sha256 || '') || entry.file !== `${entry.sha256}.${ext}` || entry.bytes !== bytes.length || sha(bytes) !== entry.sha256) throw Error(`invalid replay fixture ${url}`)
  if (json) { const data = JSON.parse(bytes.toString('utf8')); if (data.id !== Number(url.split('/').at(-1)) || !Number.isInteger(data.weight) || data.weight <= 0) throw Error(`invalid replay payload ${url}`) }
  else if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw Error(`invalid replay PNG ${url}`)
  return true
}

export async function chromeBinary() {
  const bin = process.env.CHROME_BIN || join(process.env.HOME || '', '.cache', 'puppeteer', 'chrome', `linux-${chromePin.version}`, 'chrome-linux64', 'chrome')
  if (!isAbsolute(bin)) throw Error('CHROME_BIN must be an absolute Chrome for Testing executable')
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(bin)) digest.update(chunk)
  if (digest.digest('hex') !== chromePin.elfSha256) throw Error('Chrome for Testing pinned executable SHA256 required')
  const version = execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 5000 }).trim()
  if (version !== `Google Chrome for Testing ${chromePin.version}`) throw Error(`Chrome for Testing pinned version required; got ${version}`)
  return { bin, version }
}

export function connect(url, { Socket = WebSocket, timeoutMs = 8000 } = {}) {
  const ws = new Socket(url)
  const pending = new Map(), listeners = []
  let id = 0, closed = false, disconnected = false, resolveReady, rejectReady
  const ready = new Promise((yes, no) => { resolveReady = yes; rejectReady = no })
  const fail = error => {
    if (closed) return
    closed = true
    clearTimeout(opening)
    rejectReady(error)
    for (const task of pending.values()) task.reject(error)
    pending.clear()
    if (ws.readyState !== 3) ws.close()
  }
  const opening = setTimeout(() => fail(Error('CDP connect deadline')), timeoutMs)
  ws.addEventListener('open', () => { clearTimeout(opening); resolveReady() }, { once: true })
  ws.addEventListener('error', () => fail(Error('CDP socket error')))
  ws.addEventListener('close', () => { disconnected = true; fail(Error('CDP socket closed')) })
  ws.addEventListener('message', event => {
    let msg
    try { msg = JSON.parse(event.data) } catch { fail(Error('CDP invalid response')); return }
    if (msg.id) {
      const task = pending.get(msg.id)
      if (task) { pending.delete(msg.id); msg.error ? task.reject(Error(JSON.stringify(msg.error))) : task.resolve(msg.result) }
    } else for (const listener of listeners) listener(msg)
  })
  return { ready, get disconnected() { return disconnected }, on: fn => listeners.push(fn), send: async (method, params = {}) => {
    await ready
    if (closed) throw Error('CDP socket closed')
    const key = ++id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(key); reject(Error(`CDP ${method} deadline`)) }, timeoutMs)
      pending.set(key, { resolve: value => { clearTimeout(timer); resolve(value) }, reject: error => { clearTimeout(timer); reject(error) } })
      try { ws.send(JSON.stringify({ id: key, method, params })) } catch (error) { pending.get(key).reject(error); pending.delete(key) }
    })
  }, close: () => fail(Error('CDP socket closed')) }
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw Error(result.exceptionDetails.text)
  return result.result.value
}

async function createLocalServer(dist, base) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon', '.webp': 'image/webp' }
  const server = createServer(async (req, res) => {
    if (req.method !== 'GET') { res.writeHead(405).end(); return }
    const path = new URL(req.url, 'http://localhost').pathname
    const stripped = base !== '/' && path.startsWith(base) ? path.slice(base.length) : path.slice(1)
    const file = resolve(dist, stripped || 'index.html')
    if (!file.startsWith(dist + '/') || path.includes('..')) { res.writeHead(404).end(); return }
    try { const data = await readFile(file); res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Content-Length': data.length }); res.end(data) } catch { res.writeHead(404).end() }
  })
  await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes) })
  return { server, port: server.address().port }
}

async function waitFor(fn, label, ms = 12000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { const result = await fn(); if (result) return result } catch (err) { last = err }; await delay(80) }
  throw Error(`deadline: ${label}: ${last || 'condition not met'}`)
}

async function newPage(port, url) {
  const response = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT', signal: AbortSignal.timeout(8000) })
  if (!response.ok) throw Error(`CDP target ${response.status}`)
  const target = await response.json()
  return Object.assign(connect(target.webSocketDebuggerUrl), { targetId: target.id })
}

async function closeTargetAndDrain(cdp, port, watched) {
  const response = await fetch(`http://127.0.0.1:${port}/json/close/${cdp.targetId}`, { signal: AbortSignal.timeout(8000) })
  if (!response.ok && response.status !== 404) throw Error('CDP target close failed')
  await waitFor(async () => {
    const listing = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(8000) })
    if (!listing.ok) throw Error('CDP target listing failed')
    return !(await listing.json()).some(target => target.id === cdp.targetId)
  }, 'owned target shutdown')
  cdp.close()
  await waitFor(() => cdp.disconnected, 'owned CDP socket shutdown')
  let drained = 0
  while (drained < watched.length) {
    const batch = watched.slice(drained)
    drained = watched.length
    await Promise.all(batch)
  }
}

export async function validateOutputDirectory(directory, repository = root) {
  const out = resolve(directory)
  if (out === repository || out.startsWith(repository + '/')) throw Error('output must be outside repository')
  try { await lstat(out); throw Error('output directory must not already exist') } catch (error) { if (error.code !== 'ENOENT') throw error }
  const outputParent = await realpath(dirname(out))
  const repositoryPath = await realpath(repository)
  if (outputParent === repositoryPath || outputParent.startsWith(repositoryPath + '/')) throw Error('output parent must be outside repository')
  return out
}

async function run() {
  const chrome = await chromeBinary()
  const args = process.argv.slice(2)
  if (args[0] !== '--output-dir' || !args[1] || args.length !== 2) throw Error('usage: --output-dir NEW_PRIVATE_DIRECTORY')
  const out = await validateOutputDirectory(args[1])
  const dist = resolve(root, 'dist')
  const index = await readFile(join(dist, 'index.html'))
  const match = index.toString().match(/(?:src|href)=["'](\/[^"']*\/assets\/)/)
  const base = match ? match[1].slice(0, -'assets/'.length) : '/'
  const buildHash = sha(index)
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).trim()
  const fixturePath = join(root, 'tests/fixtures/native-ui/manifest.json')
  const manifest = JSON.parse(await readFile(fixturePath, 'utf8'))
  const replayBytes = new Map()
  for (const [url, entry] of Object.entries(manifest)) {
    if (!/^[a-f0-9]{64}\.(?:png|json)$/.test(entry.file || '') || entry.file !== `${entry.sha256}.${entry.mime === 'image/png' ? 'png' : 'json'}`) throw Error(`invalid replay fixture filename ${url}`)
    const fixtureFile = join(root, 'tests/fixtures/native-ui', entry.file)
    if (!(await lstat(fixtureFile)).isFile()) throw Error(`invalid replay fixture file ${url}`)
    const bytes = await readFile(fixtureFile)
    validateFixture(url, entry, bytes)
    replayBytes.set(url, bytes)
  }
  await mkdir(out, { mode: 0o700 })
  await mkdir(join(out, 'evidence'), { mode: 0o700 })
  const profile = await mkdtemp(join(tmpdir(), 'pokemon-native-ui-'))
  let child, server, browserExit, browserOutput = ''
  const report = { status: 'failed', head, headTree: tree, gateSourceSha256: sha(await readFile(fileURLToPath(import.meta.url))), fixtureManifestSha256: sha(await readFile(fixturePath)), buildHash, base, browser: chrome.version, routes: [], negativeControls: [], unknownRequests: [], replayedResources: [], failures: [], cleanup: false }
  try {
    const local = await createLocalServer(dist, base)
    server = local.server
    child = spawn(chrome.bin, ['--headless=new', '--no-sandbox', '--disable-background-networking', '--disable-extensions', '--no-first-run', '--force-device-scale-factor=1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'], detached: process.env.PCA_VERIFY_OWNED_GROUP !== '1' })
    browserExit = new Promise(resolveExit => child.once('exit', (code, signal) => resolveExit({ code, signal })))
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { browserOutput = (browserOutput + chunk.toString()).slice(-12000) })
    report.browserPid = child.pid
    const debugPort = await waitFor(async () => { const text = await readFile(join(profile, 'DevToolsActivePort'), 'utf8'); return Number(text.split('\n')[0]) }, 'Chrome CDP')
    for (const route of routes) for (const viewport of viewports) {
      const url = `http://127.0.0.1:${local.port}${base}${route.hash}`
      let cdp = await newPage(debugPort, 'about:blank')
      let errors = [], consoleErrors = [], failedAssets = [], unknownRequests = []
      const watched = []
      let negativeTarget = false
      try {
        const observe = msg => {
          if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text)
          if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push(msg.params.args.map(x => x.value || x.description).join(' '))
          if (msg.method === 'Network.loadingFailed' && !msg.params.canceled) failedAssets.push(msg.params.errorText)
          if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) failedAssets.push(`${msg.params.response.status} ${msg.params.response.url}`)
          if (msg.method === 'Fetch.requestPaused') {
            const request = msg.params.request
            const target = request.url
            const cmd = async () => {
              if (target.startsWith(`http://127.0.0.1:${local.port}/`)) {
                if (request.method !== 'GET') { unknownRequests.push(`${request.method} local`); await cdp.send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'BlockedByClient' }) }
                else await cdp.send('Fetch.continueRequest', { requestId: msg.params.requestId })
              } else if (manifest[target] && request.method === 'GET') {
                const entry = manifest[target]
                const bytes = replayBytes.get(target)
                await cdp.send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: entry.mime }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: bytes.toString('base64') })
                report.replayedResources.push({ url: target, sha256: entry.sha256, bytes: bytes.length, case: `${route.id}/${viewport.id}`, phase: negativeTarget ? 'negative' : 'positive' })
              } else {
                unknownRequests.push(`${request.method} ${target}`)
                await cdp.send('Fetch.failRequest', { requestId: msg.params.requestId, errorReason: 'BlockedByClient' })
              }
            }
            watched.push(cmd().catch(error => errors.push(String(error))))
          }
        }
        cdp.on(observe)
        await cdp.ready
        await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable')
        await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false })
        await cdp.send('Page.navigate', { url })
        await waitFor(() => evaluate(cdp, `document.readyState === 'complete' && location.hash === ${JSON.stringify(route.hash)} && document.querySelector(${JSON.stringify(route.selectors.at(-1))}) && document.querySelector('#root')?.innerText.length > 10`), route.id)
        const before = await evaluate(cdp, `document.querySelector(${JSON.stringify(route.control)})?.${route.action === 'checkbox' ? 'checked' : 'value'}`)
        if (before === undefined) throw Error(`missing interactive control ${route.control}`)
        await evaluate(cdp, `document.querySelector(${JSON.stringify(route.control)}).scrollIntoView({block:'center',inline:'center'})`)
        const rect = await evaluate(cdp, `(() => { const r = document.querySelector(${JSON.stringify(route.control)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2} })()`)
        await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 })
        if (route.action === 'checkbox') {
          if (await evaluate(cdp, `document.querySelector(${JSON.stringify(route.control)})?.checked`) === before) throw Error(`native checkbox click did not change ${route.control}`)
        } else for (const char of route.input) await cdp.send('Input.insertText', { text: char })
        const after = route.action === 'checkbox' ? await evaluate(cdp, `document.querySelector(${JSON.stringify(route.control)})?.checked`) : await waitFor(() => evaluate(cdp, `(() => { const e = document.querySelector(${JSON.stringify(route.control)}); return e?.value !== ${JSON.stringify(before)} && e?.value })()`), `${route.id} interaction`)
        await Promise.all(watched)
        const metrics = await evaluate(cdp, `(() => { const root=document.documentElement; return {ready:document.readyState==='complete',hash:location.hash,textLength:document.querySelector('#root')?.innerText.length||0,missingSelectors:${JSON.stringify(route.selectors)}.filter(s=>!document.querySelector(s)),viewportWidth:innerWidth,clientWidth:root.clientWidth,scrollWidth:Math.max(root.scrollWidth,document.body.scrollWidth),semantic:!!document.querySelector(${JSON.stringify(route.control)}),title:document.title} })()`)
        const result = { ...metrics, expectedHash: route.hash, requestedWidth: viewport.width, interaction: true, before, after, runtimeErrors: [...errors], consoleErrors: [...consoleErrors], failedAssets: [...failedAssets], unknownRequests: [...unknownRequests] }
        await waitFor(() => evaluate(cdp, `Array.from(document.images).filter(i=>i.getBoundingClientRect().width && i.getBoundingClientRect().height && i.getBoundingClientRect().bottom > 0 && i.getBoundingClientRect().top < innerHeight).every(i=>i.complete && i.naturalWidth > 0)`), `${route.id} visible images`)
        const png = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true })).data, 'base64')
        const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
        if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex')) || width !== viewport.width || height !== viewport.height) throw Error(`invalid PNG dimensions ${width}x${height}`)
        const name = `${route.id}-${viewport.id}.png`
        const handle = await open(join(out, 'evidence', name), 'wx'); await handle.writeFile(png); await handle.close()
        const row = { id: route.id, viewport: viewport.id, result, errors: [], screenshot: `evidence/${name}`, screenshotSha256: sha(png), screenshotDimensions: [width, height], screenshotBytes: png.length }
        report.routes.push(row)
        await closeTargetAndDrain(cdp, debugPort, watched)
        row.result.runtimeErrors = [...errors]; row.result.consoleErrors = [...consoleErrors]; row.result.failedAssets = [...failedAssets]; row.result.unknownRequests = [...unknownRequests]
        row.errors = validateCase(row.result)
        report.unknownRequests.push(...unknownRequests)
        if (row.errors.length) report.failures.push(`${route.id}/${viewport.id}: ${row.errors.join(',')}`)
        if (route.id === 'party' && viewport.id === 'desktop') {
          negativeTarget = true
          cdp = await newPage(debugPort, 'about:blank')
          errors = []; consoleErrors = []; failedAssets = []; unknownRequests = []
          watched.length = 0
          cdp.on(observe)
          await cdp.ready
          await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable')
          await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
          await cdp.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false })
          await cdp.send('Page.navigate', { url })
          await waitFor(() => evaluate(cdp, `document.readyState === 'complete' && !!document.querySelector('.manage-entry-grid')`), 'negative target')
          const originalHash = result.hash
          await evaluate(cdp, `history.replaceState(null,'','#/native-gate-missing')`)
          const wrongRoute = await evaluate(cdp, 'location.hash')
          await evaluate(cdp, `history.replaceState(null,'',${JSON.stringify(originalHash)})`)
          const routeFault = validateCase({ ...result, hash: wrongRoute })
          await evaluate(cdp, `document.querySelector('.manage-entry-grid').remove()`)
          const missing = await evaluate(cdp, `${JSON.stringify(route.selectors)}.filter(s=>!document.querySelector(s))`)
          const selectorFault = validateCase({ ...result, missingSelectors: missing })
          const widthFault = await evaluate(cdp, `(() => { const e=document.createElement('div');e.style.width='5000px';document.body.append(e); return document.documentElement.scrollWidth })()`)
          const overflowFault = validateCase({ ...result, scrollWidth: widthFault })
          await evaluate(cdp, `setTimeout(()=>{throw Error('native-gate-injected-window-error')},0)`)
          await waitFor(() => errors.some(message => message.includes('native-gate-injected-window-error')), 'injected browser exception')
          const runtimeFault = validateCase({ ...result, runtimeErrors: [...errors] })
          await evaluate(cdp, `(() => { const img=new Image();img.src='/__native_gate_missing_asset.png';document.body.append(img) })()`)
          await waitFor(() => failedAssets.some(message => message.includes('__native_gate_missing_asset.png')), 'injected missing local asset')
          const assetFault = validateCase({ ...result, failedAssets: [...failedAssets] })
          for (const [name, observed, category] of [['route', routeFault, 'route'], ['selector', selectorFault, 'selectors'], ['overflow', overflowFault, 'overflow'], ['window-error', runtimeFault, 'runtime'], ['local-asset', assetFault, 'assets']]) {
            const pass = observed.includes(category)
            report.negativeControls.push({ name, expectedFailure: category, observedFailures: observed, pass })
            if (!pass) report.failures.push(`negative control ${name} did not fail ${category}`)
          }
        }
      } catch (error) { const controls = await evaluate(cdp, `Array.from(document.querySelectorAll('input,select,button')).slice(0,65).map(e=>({tag:e.tagName,id:e.id,cls:e.className,html:e.outerHTML.slice(0,180)}))`).catch(() => []); report.failures.push(`${route.id}/${viewport.id}: ${String(error)}`); report.routes.push({ id: route.id, viewport: viewport.id, error: String(error), controls, runtimeErrors: errors, consoleErrors, failedAssets, unknownRequests }) }
      finally {
        try {
          await closeTargetAndDrain(cdp, debugPort, watched)
          report.unknownRequests.push(...unknownRequests)
          if (negativeTarget && (errors.length !== 1 || !errors[0].includes('native-gate-injected-window-error') || consoleErrors.length || failedAssets.length !== 1 || !failedAssets[0].includes('__native_gate_missing_asset.png'))) report.failures.push('negative target produced an unexpected runtime or asset failure')
        } catch (error) { report.failures.push(`target cleanup: ${String(error)}`) }
        cdp.close()
      }
    }
    report.status = 'failed'
  } finally {
    if (child) {
      const stop = signal => { try { process.kill(process.env.PCA_VERIFY_OWNED_GROUP === '1' ? child.pid : -child.pid, signal) } catch (error) { if (error.code !== 'ESRCH') report.failures.push(`browser cleanup: ${error.message}`) } }
      if (child.exitCode === null && child.signalCode === null) stop('SIGTERM')
      let exit = await Promise.race([browserExit, delay(3000).then(() => null)])
      if (!exit) { stop('SIGKILL'); exit = await Promise.race([browserExit, delay(3000).then(() => null)]) }
      if (!exit) report.failures.push('browser cleanup: browser exit deadline')
      report.browserExit = exit
      report.browserDiagnostics = browserOutput.replace(/ws:\/\/[^\s]+/g, '[redacted-cdp]').replace(/\/[A-Za-z0-9_./-]*pokemon-native-ui-[A-Za-z0-9_-]+/g, '[redacted-profile]').slice(-4000)
    }
    if (server) await new Promise(yes => server.close(error => { if (error) report.failures.push(`server cleanup: ${error.message}`); yes() }))
    if (!report.failures.some(f => f.startsWith('browser cleanup:'))) { try { await rm(profile, { recursive: true, force: true }) } catch (error) { report.failures.push(`browser cleanup: profile removal ${error.message}`) } }
    report.cleanup = !report.failures.some(f => f.startsWith('target cleanup:') || f.startsWith('browser cleanup:') || f.startsWith('server cleanup:')) && Boolean(report.browserExit)
    report.failures.push(...validateReport(report))
    report.status = report.failures.length ? 'failed' : 'passed'
    const json = JSON.stringify(report, null, 2) + '\n'
    const handle = await open(join(out, 'report.json'), 'wx'); await handle.writeFile(json); await handle.close()
    const md = `# Native Chrome built-app UI gate\n\nStatus: ${report.status}. ${report.routes.length} route/viewport observations; ${report.failures.length} failures.\n\n${report.failures.join('\n') || 'All observed core cases passed.'}\n\nBrowser: ${report.browser}; source HEAD ${head}; index SHA256 ${buildHash}.\n\nUntested: full menu ledger, history Back/Forward, reload, keyboard Enter/IME, persisted storage.\n`
    const text = await open(join(out, 'report.md'), 'wx'); await text.writeFile(md); await text.close()
  }
  if (report.failures.length) throw Error(report.failures.join('; '))
  console.log(`Native Chrome: ${report.routes.length} observations passed; ${out}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run().catch(error => { console.error(String(error)); process.exitCode = 1 })
