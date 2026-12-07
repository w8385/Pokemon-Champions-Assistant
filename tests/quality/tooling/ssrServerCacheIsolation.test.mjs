import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createSsrServer } from '../../support/ssrServer.mjs'

const config = { appType: 'custom', logLevel: 'silent' }
const sharedCache = resolve('node_modules/.vite')

test('SSR fixture never creates a client dependency optimizer despite React plugin includes', async () => {
  const server = await createSsrServer(config)
  try {
    assert.ok(server.config.plugins.some(plugin => plugin.name === 'vite:react-refresh'))
    assert.equal(server.config.environments.client.optimizeDeps.noDiscovery, true)
    assert.deepEqual(server.config.environments.client.optimizeDeps.include ?? [], [])
    assert.ok('depsOptimizer' in server.environments.client)
    assert.equal(server.environments.client.depsOptimizer, undefined)
    const module = await server.ssrLoadModule('/src/domain/party/partyWorkspace.ts')
    assert.equal(typeof module.initializeWorkspace, 'function')
  } finally { await server.close() }
})

async function closeAll(servers) {
  const results = await Promise.allSettled(servers.map(server => server.close()))
  for (const result of results) if (result.status === 'rejected') throw result.reason
}

test('parallel real SSR servers own distinct caches and close only their own cache', async () => {
  const servers = []
  try {
    const created = await Promise.allSettled([createSsrServer(config), createSsrServer(config)])
    servers.push(...created.filter(result => result.status === 'fulfilled').map(result => result.value))
    for (const result of created) if (result.status === 'rejected') throw result.reason
    const [first, second] = servers
    const [firstCache, secondCache] = servers.map(server => resolve(server.config.cacheDir))
    assert.notEqual(firstCache, secondCache)
    assert.equal(dirname(firstCache), tmpdir())
    assert.equal(dirname(secondCache), tmpdir())
    assert.notEqual(firstCache, sharedCache)
    assert.notEqual(secondCache, sharedCache)
    const [firstModule, secondModule] = await Promise.all(servers.map(server => server.ssrLoadModule('/src/domain/party/partyWorkspace.ts')))
    assert.equal(typeof firstModule.initializeWorkspace, 'function')
    assert.equal(typeof secondModule.initializeWorkspace, 'function')
    writeFileSync(resolve(secondCache, 'peer-sentinel'), 'peer-owned')
    const closingFirst = first.close()
    assert.equal(first.close(), closingFirst)
    await closingFirst
    assert.equal(existsSync(firstCache), false)
    assert.equal(existsSync(resolve(secondCache, 'peer-sentinel')), true)
    await first.close()
    await second.close()
    assert.equal(existsSync(secondCache), false)
  } finally {
    await closeAll(servers)
  }
})

test('four concurrent SSR module loads leave no owned caches after parallel shutdown', async () => {
  const servers = []
  try {
    const created = await Promise.allSettled(Array.from({ length: 4 }, () => createSsrServer(config)))
    servers.push(...created.filter(result => result.status === 'fulfilled').map(result => result.value))
    for (const result of created) if (result.status === 'rejected') throw result.reason
    const caches = servers.map(server => resolve(server.config.cacheDir))
    assert.equal(new Set(caches).size, servers.length)
    const modules = await Promise.all(servers.map(server => server.ssrLoadModule('/src/domain/party/partyWorkspace.ts')))
    for (const module of modules) assert.equal(typeof module.initializeWorkspace, 'function')
    await closeAll(servers)
    for (const cache of caches) assert.equal(existsSync(cache), false)
  } finally {
    await closeAll(servers)
  }
})

test('failed Vite creation releases its allocated cache and propagates the original failure', async () => {
  let allocatedCache
  const original = new Error('intentional SSR setup failure')
  await assert.rejects(createSsrServer({ ...config, plugins: [{ name: 'failing-test-plugin', configResolved(resolved) {
    allocatedCache = resolve(resolved.cacheDir)
    throw original
  } }] }), error => error === original)
  assert.ok(allocatedCache, 'Vite must have resolved the cache before failing')
  assert.equal(existsSync(allocatedCache), false)
})

test('failed close preserves falsy original rejection reasons and still removes its cache', async () => {
  for (const reason of [undefined, null, 0, '']) {
    let injectedCloseCalled = false
    const server = await createSsrServer({ ...config, plugins: [{
      name: 'inject-original-close-rejection',
      configureServer(instance) {
        const close = instance.close.bind(instance)
        instance.close = async () => {
          injectedCloseCalled = true
          await close()
          throw reason
        }
      },
    }] })
    const cache = resolve(server.config.cacheDir)
    let rejected = false
    try {
      try { await server.close() } catch (error) {
        rejected = true
        assert.equal(error, reason)
      }
      assert.equal(injectedCloseCalled, true)
      assert.equal(rejected, true, 'close must reject even when its original reason is falsy')
      assert.equal(existsSync(cache), false)
    } finally { await server.close().catch(() => undefined) }
  }
})

test('custom cacheDir is rejected rather than silently shared', async () => {
  await assert.rejects(createSsrServer({ ...config, cacheDir: sharedCache }), /cacheDir/)
})
