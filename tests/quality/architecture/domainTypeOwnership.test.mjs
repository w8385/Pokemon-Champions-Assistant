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
const rel = file => path.relative(root, file).replaceAll(path.sep, '/')
const owners = {
  Row: 'src/domain/champions/rosterModel.ts',
  MemberConfig: 'src/domain/party/partyDraftModel.ts', PartyTuning: 'src/domain/party/partyDraftModel.ts',
  PartyMember: 'src/domain/party/partyDraftModel.ts', OpponentState: 'src/domain/party/partyDraftModel.ts',
  SavedPartyPreset: 'src/domain/party/partyDraftModel.ts',
  NatureId: 'src/domain/champions/natures.ts', StatKey: 'src/domain/champions/natures.ts',
  EffortValues: 'src/domain/champions/effortModel.ts', EffortStatKey: 'src/domain/champions/effortModel.ts',
  DamageWeather: 'src/domain/battle/battleConditions.ts', DamageTerrain: 'src/domain/battle/battleConditions.ts',
  RivalryMode: 'src/domain/battle/battleConditions.ts', SiteLanguage: 'src/shared/localization/siteLanguage.ts',
}
const expected = {
  Row: `export type Row = { id: number; key: string; name_ko: string; name_en: string; name_ja?: string; weightKg?: number; hp: number; attack: number; defense: number; spAttack: number; spDefense: number; speed: number; fast: number; neutral: number; uninvested?: number; scarf_fast: number; scarf_neutral: number; types: string[]; types_ko: string[]; abilities: string[]; abilities_ko: string[]; sprite?: string }`,
  MemberConfig: `export type MemberConfig = { nature: NatureId; scarf: boolean; speedStage: number }`,
  PartyTuning: `export type PartyTuning = { magicNumber: number; maxValue: number }`,
  PartyMember: `export type PartyMember = { key: string; config: MemberConfig; picked: boolean; evs: EffortValues; tuning: PartyTuning; item: string; ability: string }`,
  OpponentState: `export type OpponentState = { key: string; nature?: NatureId; attackEv?: number; spAttackEv?: number; item: string; ability: string; notes: string; revealedMoves: string[]; natureBoost: boolean; scarf: boolean; speedStage: number; picked: boolean; hpEv: number; defenseEv: number; spDefenseEv: number; speedEv: number; defenseNature: number; spDefenseNature: number }`,
  SavedPartyPreset: `export type SavedPartyPreset = { id: string; label: string; party: PartyMember[]; lockedMovesBySlot: string[][] }`,
  EffortValues: `export type EffortValues = { hp: number; attack: number; defense: number; spAttack: number; spDefense: number; speed: number }`,
  EffortStatKey: `export type EffortStatKey = keyof EffortValues`,
  DamageWeather: `export type DamageWeather = 'none' | 'sun' | 'rain' | 'sand' | 'snow'`,
  DamageTerrain: `export type DamageTerrain = 'none' | 'electric' | 'grassy' | 'psychic' | 'misty'`,
  RivalryMode: `export type RivalryMode = 'neutral' | 'same' | 'opposite'`,
  SiteLanguage: `export type SiteLanguage = 'ko' | 'en' | 'ja'`,
}
const printer = ts.createPrinter({ removeComments: true })
function shape(node, ast) { return printer.printNode(ts.EmitHint.Unspecified, node, ast).replace(/\s+/g, ' ').trim() }
function inspect(overrides = new Map()) {
  const errors = [], declarations = new Map(), imports = []
  for (const file of files) {
    const from = rel(file)
    const ast = ts.createSourceFile(file, overrides.get(from) ?? fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    if (ast.parseDiagnostics.length) errors.push(`parse ${from}`)
    const local = new Map()
    const resolve = spec => { const found = ts.resolveModuleName(spec, file, parsed.options, ts.sys).resolvedModule?.resolvedFileName; return found && rel(found) }
    for (const node of ast.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)) continue
      const to = resolve(node.moduleSpecifier.text)
      const named = node.importClause?.namedBindings
      if (named && ts.isNamespaceImport(named)) local.set(named.name.text, Object.entries(owners).filter(([, owner]) => owner === to).map(([name]) => name))
      if (named && ts.isNamedImports(named)) for (const el of named.elements) {
        const name = el.propertyName?.text ?? el.name.text
        if (owners[name]) {
          local.set(el.name.text, [name]); imports.push({ from, to, name })
          if (to !== owners[name]) errors.push(`wrong owner ${from} ${name}: ${to}`)
          if (!node.importClause?.isTypeOnly && !el.isTypeOnly) errors.push(`runtime type import ${from} ${name}`)
        }
      }
    }
    function walk(node) {
      if ((ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) && node.name && owners[node.name.text]) {
        const name = node.name.text
        declarations.set(name, [...(declarations.get(name) ?? []), { from, shape: shape(node, ast), exported: node.parent === ast && Boolean(node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) }])
      }
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const to = resolve(node.moduleSpecifier.text)
        if (from.startsWith('src/domain/') && to?.startsWith('src/app/')) errors.push(`domain app ${from} ${to}`)
      }
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
        const to = resolve(node.argument.literal.text)
        if (from.startsWith('src/domain/') && to?.startsWith('src/app/')) errors.push(`domain app importType ${from} ${to}`)
        const name = node.qualifier && ts.isIdentifier(node.qualifier) ? node.qualifier.text : ''
        if (owners[name] && to !== owners[name]) errors.push(`wrong owner importType ${from} ${name}: ${to}`)
      }
      if (ts.isExportDeclaration(node)) {
        const to = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? resolve(node.moduleSpecifier.text) : undefined
        const named = node.exportClause && ts.isNamedExports(node.exportClause)
        const names = named ? node.exportClause.elements.flatMap(el => node.moduleSpecifier ? [el.propertyName?.text ?? el.name.text] : local.get(el.propertyName?.text ?? el.name.text) ?? [el.propertyName?.text ?? el.name.text]) : Object.entries(owners).filter(([, owner]) => owner === to).map(([name]) => name)
        for (const name of names) if (owners[name] && from !== owners[name]) errors.push(`non-owner re-export ${from} ${name}`)
      }
      ts.forEachChild(node, walk)
    }
    walk(ast)
  }
  for (const [name, owner] of Object.entries(owners)) {
    const defs = declarations.get(name) ?? []
    if (defs.length !== 1 || defs[0].from !== owner || !defs[0].exported) errors.push(`canonical definition ${name}: ${defs.map(d => d.from)}`)
    if (expected[name] && defs.length === 1) {
      const ast = ts.createSourceFile('expected.ts', expected[name], ts.ScriptTarget.Latest, true)
      if (defs[0].shape !== shape(ast.statements[0], ast)) errors.push(`changed shape ${name}`)
    }
  }
  return { errors, imports }
}

test('domain model declarations retain their exact structural contracts and direct type owners', () => {
  assert.deepEqual(inspect().errors, [])
  const sample = fs.readFileSync(path.join(root, 'src/domain/samples/myPartyChampionsSamples.ts'), 'utf8')
  assert.match(sample, /attack: 252/)
  assert.doesNotMatch(sample, /export type EffortValues/)
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/app/types.ts'), 'utf8'), /Transitional|export type (Row|PartyMember|SiteLanguage|NatureId|StatKey|EffortStatKey|EffortValues)\b/)
})

test('real-source domain import, importType, duplicate private/interface/nested and facade mutations fail ownership', () => {
  const from = 'src/domain/battle/statProjection.ts', original = fs.readFileSync(path.join(root, from), 'utf8')
  for (const declaration of ["\nimport type { Row as OtherRow } from '../../app/types'", "\ntype OtherRow = import('../../app/types').Row", "\ntype Row = { id: number }", "\ninterface Row { id: number }", "\nnamespace Other { export type Row = { id: number } }"]) {
    assert.match(inspect(new Map([[from, original + declaration]])).errors.join('\n'), /domain app|canonical definition Row/, declaration)
  }
  const facade = 'src/adapters/catalog/data.ts', source = fs.readFileSync(path.join(root, facade), 'utf8')
  for (const declaration of ["export type { Row as Ghost } from '../../domain/champions/rosterModel'", "export type * from '../../domain/champions/rosterModel'", "import type { Row as Local } from '../../domain/champions/rosterModel'; export type { Local as Ghost }"]) {
    assert.match(inspect(new Map([[facade, source + '\n' + declaration]])).errors.join('\n'), /non-owner re-export/, declaration)
  }
})

test('old and new models are mutually assignable in one checker; unknown opponent fields remain optional', () => {
  const virtual = path.join(root, 'src/domain/party/ownershipProof.ts')
  const selected = Object.keys(expected)
  const imports = Object.entries(Object.groupBy(selected, name => owners[name])).map(([owner, names]) => `import type { ${names.map(name => `${name} as New${name}`).join(', ')} } from '${(path.posix.relative('src/domain/party', owner).replace(/\.ts$/, '').startsWith('.') ? path.posix.relative('src/domain/party', owner).replace(/\.ts$/, '') : './' + path.posix.relative('src/domain/party', owner).replace(/\.ts$/, ''))}'`)
  imports.push("import type { NatureId } from '../champions/natures'")
  const old = selected.map(name => expected[name].replace(`export type ${name}`, `type Old${name}`).replace(/\b(Row|MemberConfig|PartyTuning|PartyMember|OpponentState|SavedPartyPreset|EffortValues|EffortStatKey|DamageWeather|DamageTerrain|RivalryMode|SiteLanguage)\b/g, (match, symbol, position, source) => position < source.indexOf('=') ? match : `Old${symbol}`))
  const text = [...imports, ...old].join('\n')
  const host = ts.createCompilerHost(parsed.options)
  const originalExists = host.fileExists.bind(host), originalRead = host.readFile.bind(host), originalSource = host.getSourceFile.bind(host)
  host.fileExists = file => file === virtual || originalExists(file)
  host.readFile = file => file === virtual ? text : originalRead(file)
  host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => file === virtual ? ts.createSourceFile(file, text, languageVersion, true) : originalSource(file, languageVersion, onError, shouldCreateNewSourceFile)
  const program = ts.createProgram([...parsed.fileNames, virtual], parsed.options, host)
  assert.deepEqual(ts.getPreEmitDiagnostics(program).filter(d => d.file?.fileName === virtual).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), [])
  const checker = program.getTypeChecker(), source = program.getSourceFile(virtual)
  const aliases = new Map(source.statements.filter(ts.isTypeAliasDeclaration).map(n => [n.name.text, checker.getTypeAtLocation(n.name)]))
  const imported = new Map(source.statements.filter(ts.isImportDeclaration).flatMap(n => n.importClause?.namedBindings && ts.isNamedImports(n.importClause.namedBindings) ? [...n.importClause.namedBindings.elements] : []).map(el => [el.name.text, checker.getTypeAtLocation(el.name)]))
  for (const name of selected) {
    const oldType = aliases.get(`Old${name}`), newType = imported.get(`New${name}`)
    assert.ok(checker.isTypeAssignableTo(oldType, newType) && checker.isTypeAssignableTo(newType, oldType), name)
  }
  for (const key of ['nature', 'attackEv', 'spAttackEv']) assert.ok(checker.getPropertyOfType(aliases.get('OldOpponentState'), key).flags & ts.SymbolFlags.Optional, key)
  assert.deepEqual(checker.getPropertiesOfType(aliases.get('OldEffortValues')).map(p => p.name).sort(), ['attack', 'defense', 'hp', 'spAttack', 'spDefense', 'speed'].sort())
  const nature = program.getSourceFile(path.join(root, 'src/domain/champions/natures.ts'))
  const natureAlias = nature.statements.find(n => ts.isTypeAliasDeclaration(n) && n.name.text === 'NatureId')
  assert.equal(checker.getTypeAtLocation(natureAlias.name).types.length, 25)
})
