import { createServer } from 'vite'

export async function createSsrServer(config = {}) {
  if (config.server?.hmr !== undefined && config.server.hmr !== false) throw new Error('SSR fixture cannot enable HMR; use a dedicated HMR integration server')
  if (config.server?.ws !== undefined && config.server.ws !== false) throw new Error('SSR fixture cannot enable WebSocket; use a dedicated WebSocket integration server')
  if (config.server?.middlewareMode !== undefined && config.server.middlewareMode !== true) throw new Error('SSR fixture requires middleware mode')
  return createServer({
    ...config,
    server: { ...config.server, middlewareMode: true, hmr: false, ws: false },
  })
}
