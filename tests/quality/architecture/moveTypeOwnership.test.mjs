import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile)
assert.equal(config.error, undefined)
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
const files = parsed.fileNames.filter(file => file.startsWith(path.join(root, 'src') + path.sep))
const relative = file => path.relative(root, file).replaceAll(path.sep, '/')
const owners = {
  CalcMode: 'src/domain/champions/moveModel.ts',
  MoveCategory: 'src/domain/champions/moveModel.ts',
  MoveOption: 'src/domain/champions/moveModel.ts',
  MoveMeta: 'src/domain/champions/moveModel.ts',
  ConditionalPowerValue: 'src/domain/battle/movePower.ts',
}
const shapes = {
  CalcMode: "export type CalcMode = 'physical' | 'special'",
  MoveCategory: "export type MoveCategory = CalcMode | 'status'",
  MoveOption: 'export type MoveOption = { name: string; type: string | null }',
  MoveMeta: `export type MoveMeta = {
  type: string | null
  category: MoveCategory | null
  power: number | null
  accuracy?: number | null
  pp?: number | null
  hits?: number
  hitPowers?: number[]
  variablePower?: boolean
  usesDefenseAsAttack?: boolean
  targetsDefenseStat?: 'defense' | 'spDefense'
  alwaysCrit?: boolean
  priority?: number | null
}`,
  ConditionalPowerValue: 'export type ConditionalPowerValue = number | boolean',
}
const consumers = [
  'src/App.tsx', 'src/adapters/catalog/data.ts', 'src/adapters/catalog/learnsetState.ts',
  'src/adapters/catalog/movePresentation.ts', 'src/domain/battle/battleIndices.ts',
  'src/domain/battle/damageCore.ts', 'src/domain/battle/modifierRules.ts',
  'src/domain/battle/moveEffects.ts', 'src/domain/battle/movePower.ts',
  'src/domain/champions/dexGameLearnsets.ts', 'src/domain/champions/formAwareMovePool.ts',
  'src/domain/champions/moveMetadata.ts', 'src/domain/champions/sharedLearnsets.ts',
  'src/features/damage/QuickSideCard.tsx', 'src/features/damage/prepareQuickDamageInput.ts',
  'src/features/damage/quickModel.ts', 'src/features/damage/useQuickDamageState.ts',
  'src/features/dex/DexMovePoolSection.tsx', 'src/features/party/PartyMemberCard.tsx',
  'src/features/party/PartyView.tsx', 'src/features/single/OpponentsPickView.tsx',
  'src/shared/display/PokemonCardOverview.tsx', 'src/shared/display/formatters.ts',
]
const residual = [
  'src/domain/battle/battleIndices.ts', 'src/domain/battle/modifierRules.ts',
  'src/domain/battle/moveEffects.ts', 'src/domain/battle/statProjection.ts',
  'src/domain/champions/abilityIdentity.ts', 'src/domain/champions/effortMagic.ts',
  'src/domain/champions/effortProjection.ts', 'src/domain/party/creatorPartyImport.ts',
  'src/domain/party/partyWorkspace.ts', 'src/domain/party/singleInlineEntry.ts',
  'src/domain/party/unifiedComparisonAdapter.ts', 'src/domain/samples/creatorSampleLibrary.ts',
]
const printer = ts.createPrinter({ removeComments: true })
function normalized(text, filename = 'shape.ts') {
  const ast = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true)
  assert.equal(ast.parseDiagnostics.length, 0)
  return printer.printNode(ts.EmitHint.Unspecified, ast.statements[0], ast).replace(/\s+/g, ' ').trim()
}
function inspect(overrides = new Map()) {
  const declarations = new Map(), imports = [], domainApp = [], errors = []
  for (const file of files) {
    const from = relative(file)
    const ast = ts.createSourceFile(file, overrides.get(from) ?? fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    if (ast.parseDiagnostics.length) errors.push(`parse error ${from}: ${ast.parseDiagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; ')}`)
    const localImports = new Map()
    for (const node of ast.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue
      const target = ts.resolveModuleName(node.moduleSpecifier.text, file, parsed.options, ts.sys).resolvedModule?.resolvedFileName
      const to = target && relative(target)
      const names = node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)
        ? node.importClause.namedBindings.elements : []
      if (from.startsWith('src/domain/') && to?.startsWith('src/app/')) domainApp.push({ from, to, names: names.map(el => el.propertyName?.text ?? el.name.text), typeOnly: Boolean(node.importClause?.isTypeOnly || names.every(el => el.isTypeOnly)) })
      const binding = node.importClause?.namedBindings
      if (binding && ts.isNamespaceImport(binding)) {
        const selected = Object.entries(owners).filter(([, owner]) => owner === to).map(([name]) => name)
        if (selected.length) localImports.set(binding.name.text, selected)
      }
      for (const el of names) {
        const name = el.propertyName?.text ?? el.name.text
        if (!Object.hasOwn(owners, name)) continue
        localImports.set(el.name.text, [name])
        imports.push({ from, name, local: el.name.text, to })
        if (from === owners[name]) errors.push(`owner self-import ${from} ${name}`)
        else if (to !== owners[name]) errors.push(`wrong owner ${from} ${name}: ${to}`)
        if (!node.importClause?.isTypeOnly && !el.isTypeOnly) errors.push(`runtime type import ${from} ${name}`)
      }
    }
    function walk(node) {
      if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) && node.name && Object.hasOwn(owners, node.name.text)) {
        const name = node.name.text
        const canonical = ts.isTypeAliasDeclaration(node) && node.parent === ast && node.modifiers?.some(mod => mod.kind === ts.SyntaxKind.ExportKeyword)
        declarations.set(name, [...(declarations.get(name) ?? []), { file: from, shape: canonical ? printer.printNode(ts.EmitHint.Unspecified, node, ast).replace(/\s+/g, ' ').trim() : '' }])
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const target = ts.resolveModuleName(node.moduleSpecifier.text, file, parsed.options, ts.sys).resolvedModule?.resolvedFileName
        const to = target && relative(target)
        if (from.startsWith('src/domain/') && to?.startsWith('src/app/')) domainApp.push({ from, to, names: node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.map(el => el.propertyName?.text ?? el.name.text) : [], typeOnly: node.isTypeOnly })
      }
      if (ts.isExportDeclaration(node)) {
        const target = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? ts.resolveModuleName(node.moduleSpecifier.text, file, parsed.options, ts.sys).resolvedModule?.resolvedFileName : undefined
        const to = target && relative(target)
        const names = node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements.map(el => el.propertyName?.text ?? el.name.text)
            .flatMap(name => node.moduleSpecifier ? [name] : localImports.get(name) ?? [name])
          : Object.entries(owners).filter(([, owner]) => owner === to).map(([name]) => name)
        for (const name of names) {
          if (!Object.hasOwn(owners, name) || from === owners[name]) continue
          errors.push(`${from === 'src/app/types.ts' ? 'app' : 'non-owner'} re-export ${name} ${from}`)
        }
      }
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        const target = ts.resolveModuleName(node.argument.literal.text, file, parsed.options, ts.sys).resolvedModule?.resolvedFileName
        const to = target && relative(target)
        const name = node.qualifier && ts.isIdentifier(node.qualifier) ? node.qualifier.text : ''
        if (from.startsWith('src/domain/') && to?.startsWith('src/app/')) domainApp.push({ from, to, names: [name], typeOnly: true })
        if (Object.hasOwn(owners, name) && to !== owners[name]) errors.push(`wrong owner ${from} ${name}: ${to}`)
      }
      ts.forEachChild(node, walk)
    }
    walk(ast)
  }
  for (const [name, owner] of Object.entries(owners)) {
    const defs = declarations.get(name) ?? []
    if (defs.length !== 1 || defs[0].file !== owner) errors.push(`canonical definition ${name}: ${defs.map(d => d.file).join(', ')}`)
    if (defs.length === 1 && defs[0].shape !== normalized(shapes[name])) errors.push(`changed shape ${name}`)
  }
  const actual = [...new Set(imports.map(row => row.from).filter(file => file !== 'src/app/types.ts'))].sort()
  if (JSON.stringify(actual) !== JSON.stringify([...consumers].sort())) errors.push(`consumer files: ${JSON.stringify(actual)}`)
  const remaining = domainApp.filter(edge => edge.to === 'src/app/types.ts')
  if (JSON.stringify(remaining.map(edge => edge.from).sort()) !== JSON.stringify([...residual].sort())) errors.push(`domain→app edges: ${JSON.stringify(remaining)}`)
  if (remaining.some(edge => !edge.typeOnly)) errors.push('runtime domain→app edge')
  return { errors, declarations, imports, domainApp }
}

test('five move types have exact canonical declarations and every actual consumer imports its owner', () => {
  const result = inspect()
  assert.deepEqual(result.errors, [])
  assert.equal(result.imports.length > 23, true)
  assert.equal(result.domainApp.length, 12)
})

test('real domain and adapter import mutations back to app/types are rejected', () => {
  for (const from of ['src/domain/battle/damageCore.ts', 'src/adapters/catalog/data.ts']) {
    const original = fs.readFileSync(path.join(root, from), 'utf8')
    const changed = original.replace(/from '\.\.\/\.\.\/domain\/champions\/moveModel'/, "from '../../app/types'")
      .replace(/from '\.\.\/champions\/moveModel'/, "from '../../app/types'")
    assert.notEqual(changed, original, from)
    assert.match(inspect(new Map([[from, changed]])).errors.join('\n'), /wrong owner/)
  }
})

test('duplicate and app re-export mutations cannot create a ghost authority', () => {
  const from = 'src/app/types.ts'
  const original = fs.readFileSync(path.join(root, from), 'utf8')
  assert.match(inspect(new Map([[from, `${original}\nexport type MoveMeta = { type: string | null }\n`]])).errors.join('\n'), /canonical definition MoveMeta/)
  assert.match(inspect(new Map([[from, `${original}\nexport type { MoveMeta } from '../domain/champions/moveModel'\n`]])).errors.join('\n'), /app re-export MoveMeta/)
  assert.match(inspect(new Map([[from, `${original}\nexport type { MoveMeta as GhostMove } from '../domain/champions/moveModel'\n`]])).errors.join('\n'), /app re-export MoveMeta/)
})

test('private alias, interface and nested declarations cannot duplicate move authorities', () => {
  for (const [from, declaration] of [
    ['src/app/types.ts', 'type MoveMeta = { type: string | null }'],
    ['src/adapters/catalog/data.ts', 'interface MoveMeta { type: string | null }'],
    ['src/adapters/catalog/data.ts', 'namespace Ghost { export type MoveMeta = { type: string | null } }'],
  ]) {
    const original = fs.readFileSync(path.join(root, from), 'utf8')
    const result = inspect(new Map([[from, `${original}\n${declaration}\n`]]))
    assert.match(result.errors.join('\n'), /canonical definition MoveMeta/, `${from}: ${declaration}`)
  }
  const from = 'src/adapters/catalog/data.ts'
  const original = fs.readFileSync(path.join(root, from), 'utf8')
  assert.match(inspect(new Map([[from, `${original}\ntype MoveMeta = {\n`]])).errors.join('\n'), /parse error/)
})

test('non-app named, renamed, wildcard, namespace and local re-exports cannot barrel move types', () => {
  const from = 'src/adapters/catalog/data.ts'
  const original = fs.readFileSync(path.join(root, from), 'utf8')
  for (const declaration of [
    "export type { MoveMeta } from '../../domain/champions/moveModel'",
    "export type { MoveMeta as GhostMove } from '../../domain/champions/moveModel'",
    "export type * from '../../domain/champions/moveModel'",
    "export type * as GhostMoves from '../../domain/champions/moveModel'",
    "import type { MoveMeta as LocalMove } from '../../domain/champions/moveModel'; export type { LocalMove as GhostMove }",
  ]) {
    const result = inspect(new Map([[from, `${original}\n${declaration}\n`]]))
    assert.match(result.errors.join('\n'), /re-export MoveMeta/, declaration)
  }
  assert.deepEqual(inspect(new Map([[from, `${original}\nexport type * from '../../domain/champions/sharedLearnsets'\n`]])).errors, [])
})

test('namespace imports locally re-exported from canonical owners cannot barrel selected types', () => {
  const from = 'src/adapters/catalog/data.ts'
  const original = fs.readFileSync(path.join(root, from), 'utf8')
  for (const declaration of [
    "import type * as Moves from '../../domain/champions/moveModel'; export type { Moves }",
    "import type * as Moves from '../../domain/champions/moveModel'; export type { Moves as GhostMoves }",
    "import * as Moves from '../../domain/champions/moveModel'; export { Moves }",
  ]) {
    const result = inspect(new Map([[from, `${original}\n${declaration}\n`]]))
    assert.match(result.errors.join('\n'), /non-owner re-export MoveMeta/, declaration)
  }
  const unrelated = "import type * as Other from '../../domain/champions/sharedLearnsets'; export type { Other }"
  assert.deepEqual(inspect(new Map([[from, `${original}\n${unrelated}\n`]])).errors, [])
})
