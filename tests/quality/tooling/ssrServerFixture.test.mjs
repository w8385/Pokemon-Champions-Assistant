import test from 'node:test'
import assert from 'node:assert/strict'
import { createSsrServer } from '../../support/ssrServer.mjs'

test('SSR server fixture disables HMR and retains middleware lifecycle', async () => {
  const server = await createSsrServer({ appType: 'custom', logLevel: 'silent' })
  try {
    assert.equal(server.config.server.middlewareMode, true)
    assert.equal(server.config.server.hmr, false)
    assert.equal(server.config.server.ws, false)
    assert.equal(server.ws.httpServer, undefined)
  } finally { await server.close() }
})

test('SSR fixture rejects callers requiring HMR or disabling middleware', async () => {
  await assert.rejects(createSsrServer({ server: { hmr: true } }), /HMR/)
  await assert.rejects(createSsrServer({ server: { ws: true } }), /WebSocket/)
  await assert.rejects(createSsrServer({ server: { middlewareMode: false } }), /middleware/)
})
