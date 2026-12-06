import assert from 'node:assert/strict'
import test from 'node:test'
import { ESLint } from 'eslint'

const eslint = new ESLint({ overrideConfigFile: 'eslint.config.mjs' })

test('source and untyped tools receive applicable lint rules', async () => {
  const source = await eslint.calculateConfigForFile('src/main.tsx')
  const tool = await eslint.calculateConfigForFile('scripts/quality/checks/check-damage-parity.mjs')
  assert.equal(source.rules['@typescript-eslint/no-unused-vars'][0], 2)
  assert.equal(tool.rules['no-unused-vars'][0], 2)
  assert.equal(source.rules['no-undef'][0], 0)
  assert.equal(tool.rules['@typescript-eslint/no-unsafe-assignment'], undefined)
})

test('inline suppression cannot hide a violation', async () => {
  const [result] = await eslint.lintText('/* eslint-disable no-undef */\nmissingIdentifier()', { filePath: 'scripts/lint-policy-probe.mjs' })
  assert.ok(result.messages.some(({ message, severity }) => message.includes('has no effect') && severity > 0))
  assert.ok(result.messages.some(({ ruleId, severity }) => ruleId === 'no-undef' && severity === 2))
})

test('types and scripts both fail on invalid code', async () => {
  const [typed] = await eslint.lintText('export const unused = 1\nconst neverUsed = 2', { filePath: 'src/main.tsx' })
  const [untyped] = await eslint.lintText('missingIdentifier()', { filePath: 'scripts/lint-policy-probe.mjs' })
  assert.ok(typed.messages.some(({ ruleId }) => ruleId === '@typescript-eslint/no-unused-vars'))
  assert.ok(untyped.messages.some(({ ruleId }) => ruleId === 'no-undef'))
})
