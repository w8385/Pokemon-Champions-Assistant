import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

export async function createSsrServer(config = {}) {
  if (config.server?.hmr !== undefined && config.server.hmr !== false) throw new Error('SSR fixture cannot enable HMR; use a dedicated HMR integration server')
  if (config.server?.ws !== undefined && config.server.ws !== false) throw new Error('SSR fixture cannot enable WebSocket; use a dedicated WebSocket integration server')
  if (config.server?.middlewareMode !== undefined && config.server.middlewareMode !== true) throw new Error('SSR fixture requires middleware mode')
  if (config.cacheDir !== undefined) throw new Error('SSR fixture owns its cacheDir; omit cacheDir to allocate an isolated temporary cache')

  const cacheDir = await mkdtemp(join(tmpdir(), 'pokemon-champions-ssr-'))
  let server
  try {
    server = await createServer({
      ...config,
      cacheDir,
      server: { ...config.server, middlewareMode: true, hmr: false, ws: false },
      plugins: [config.plugins, {
        name: 'ssr-fixture-disable-client-optimizer',
        configResolved(resolved) {
          const options = resolved.environments.client.optimizeDeps
          options.noDiscovery = true
          options.include = []
        },
      }],
    })
  } catch (error) {
    try { await rm(cacheDir, { recursive: true, force: true }) }
    catch (cleanupError) { console.error('SSR fixture cache cleanup failed after server creation failed:', cleanupError) }
    throw error
  }

  const closeServer = server.close.bind(server)
  let closePromise
  server.close = () => {
    closePromise ??= (async () => {
      let closeError
      let closeFailed = false
      try { await closeServer() }
      catch (error) { closeFailed = true; closeError = error }
      try { await rm(cacheDir, { recursive: true, force: true }) }
      catch (cleanupError) {
        if (!closeFailed) throw cleanupError
        console.error('SSR fixture cache cleanup failed after server close failed:', cleanupError)
      }
      if (closeFailed) throw closeError
    })()
    return closePromise
  }
  return server
}
