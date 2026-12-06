import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'

const source = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const ast = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const declarations = new Map()
const anchors = []
const buttons = []
function visit(node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) declarations.set(node.name.text, node)
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === 'a' && node.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.text === 'className' && prop.initializer?.getText(ast).includes('dex-chip-button'))) anchors.push(node)
  if (ts.isJsxOpeningElement(node) && node.tagName.getText(ast) === 'button' && node.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.text === 'onClick' && /importCreatorParty|saveCurrentSample/.test(prop.initializer?.getText(ast) ?? ''))) buttons.push(node)
  ts.forEachChild(node, visit)
}
visit(ast)
const compile = text => ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } }).outputText
function owner(name, context) {
  const declaration = declarations.get(name)
  assert.ok(declaration, name)
  vm.runInContext(compile(`globalThis.owner = ${declaration.initializer.getText(ast)}`), context)
  return context.owner
}
function propsFor(anchor, context) {
  const attributes = anchor.attributes.properties.filter(prop => ts.isJsxSpreadAttribute(prop) || (ts.isJsxAttribute(prop) && prop.name.text.startsWith('on'))).map(prop => {
    if (ts.isJsxSpreadAttribute(prop)) return `...(${prop.expression.getText(ast)})`
    return `${prop.name.text}: ${prop.initializer && ts.isJsxExpression(prop.initializer) ? prop.initializer.expression.getText(ast) : prop.initializer?.getText(ast)}`
  }).join(',')
  vm.runInContext(compile(`globalThis.props = ({${attributes}})`), context)
  return context.props
}

test('creator import event validates before consuming clock and preserves payload, error and route', () => {
  assert.ok(/importCreatorParty\s*=\s*\(source: ReturnType<typeof groupCreatorSources>\[number\], eventClock: \(\) => number\)/.test(source), 'creator event clock port')
  let clockReads = 0
  const routes = [], presets = [], errors = []
  const prepared = { party: [{ key: 'pikachu' }], lockedMovesBySlot: [['10만볼트']] }
  const context = vm.createContext({ prepareCreatorParty: source => source.valid ? prepared : null, indexByKey: new Map(), lt: text => text, addPreset: p => presets.push(p), setCreatorPartyImportError: e => errors.push(e), setMainSection: route => routes.push(route), setActiveTab: route => routes.push(route) })
  const importParty = owner('importCreatorParty', context)
  assert.equal(clockReads, 0, 'render/handler creation must not read clock')
  const eventClock = () => { clockReads++; return 12345 }
  importParty({ valid: false }, eventClock)
  assert.equal(clockReads, 0); assert.equal(presets.length, 0); assert.deepEqual(routes, [])
  assert.equal(errors.length, 1)
  importParty({ valid: true, sourceId: 'source-x', creator: 'Creator', title: 'Title' }, eventClock)
  assert.equal(clockReads, 1); assert.equal(presets.length, 1)
  assert.equal(presets[0].id, 'creator-source-x-12345')
  assert.equal(presets[0].label, 'Creator · Title')
  assert.equal(presets[0].party, prepared.party)
  assert.equal(presets[0].lockedMovesBySlot, prepared.lockedMovesBySlot)
  assert.deepEqual(errors, ['여섯 슬롯의 검증된 구성을 확인할 수 없습니다.', ''])
  assert.deepEqual(routes, ['party', 'party'])
  assert.equal(buttons.length, 3)
})

test('real import and save button onClick bindings defer clock until accepted action', () => {
  let ticks = 0, accepted = false
  const saved = [], presets = []
  const context = vm.createContext({ Date: { now: () => { ticks++; return 999 } }, librarySource: { sourceId: 'library', title: 'Party' }, relatedCreatorParties: { library: { sourceId: 'related', title: 'Party' } }, prepareCreatorParty: () => accepted ? { party: [], lockedMovesBySlot: [] } : null, indexByKey: new Map(), lt: text => text, addPreset: record => presets.push(record), setCreatorPartyImportError() {}, setMainSection() {}, setActiveTab() {}, sampleLabelDraft: 'Sample', sampleRow: {}, siteLanguage: 'ko', sampleForge: { evs: {}, config: {}, tuning: {} }, sampleLockedMoves: [], displayName: () => 'Name', natureLabel: () => 'Nature', setSavedSamples: fn => saved.splice(0, saved.length, ...fn(saved)), setSampleLabelDraft() {} })
  context.importCreatorParty = owner('importCreatorParty', context)
  context.saveCurrentSample = owner('saveCurrentSample', context)
  const clicks = buttons.map(button => {
    const click = button.attributes.properties.find(prop => ts.isJsxAttribute(prop) && prop.name.text === 'onClick')
    return vm.runInContext(compile(click.initializer.expression.getText(ast)), context)
  })
  assert.equal(ticks, 0)
  for (const click of clicks.slice(0, 2)) click()
  assert.equal(ticks, 0); assert.equal(presets.length, 0)
  accepted = true
  for (const click of clicks.slice(0, 2)) click()
  assert.equal(ticks, 2); assert.deepEqual(presets.map(p => p.id), ['creator-library-999', 'creator-related-999'])
  clicks[2](); assert.equal(ticks, 3); assert.equal(saved[0].id, 'sample-999')
})

test('sample save event consumes one clock and isolates nested copy, four filtered moves and clears label', () => {
  assert.ok(/saveCurrentSample\s*=\s*\(eventClock: \(\) => number\)/.test(source), 'sample event clock port')
  let clockReads = 0
  const samples = [], labels = []
  const member = { key: 'pikachu', evs: { attack: 20 }, config: { nature: 'bold' }, tuning: { stage: 2 } }
  const context = vm.createContext({ sampleLabelDraft: '  Custom  ', sampleRow: { key: 'pikachu' }, siteLanguage: 'ko', sampleForge: member, sampleLockedMoves: ['', 'A', 'B', 'C', 'D', 'E'], displayName: () => '피카츄', natureLabel: () => '대담', setSavedSamples: fn => { samples.splice(0, samples.length, ...fn(samples)) }, setSampleLabelDraft: value => labels.push(value) })
  const save = owner('saveCurrentSample', context)
  assert.equal(clockReads, 0)
  save(() => { clockReads++; return 67890 })
  assert.equal(clockReads, 1)
  assert.equal(samples[0].id, 'sample-67890'); assert.equal(samples[0].label, 'Custom')
  assert.deepEqual(Array.from(samples[0].lockedMoves), ['A', 'B', 'C', 'D'])
  assert.notEqual(samples[0].member, member)
  for (const key of ['evs','config','tuning']) assert.notEqual(samples[0].member[key], member[key])
  assert.deepEqual(labels, [''])
})

test('actual dex chip native events defer binder refs and retain pointer/click behavior', () => {
  const navigable = anchors.filter(anchor => anchor.attributes.properties.some(prop => ts.isJsxAttribute(prop) && prop.name.text === 'onClick' && prop.initializer.getText(ast).includes('handleNavigableTooltipClick')))
  assert.equal(navigable.length, 2)
  for (const anchor of navigable) {
    let reads = 0, navigations = 0, shows = 0, clears = 0, prevented = 0, stopped = 0, id = 0
    const timers = new Map()
    const ref = value => ({ get current() { reads++; return value }, set current(next) { reads++; value = next } })
    const suppressFocusTooltipRef = ref(false), longPressTriggeredRef = ref(false), longPressTimerRef = ref(null)
    const context = vm.createContext({ React: { useCallback: fn => fn }, bindTooltip: () => ({ onMouseEnter() {}, onMouseLeave() { clears++ }, onBlur() { clears++ }, onFocus() { shows++ } }), clearLongPressTimer() { if (longPressTimerRef.current !== null) { timers.delete(longPressTimerRef.current); longPressTimerRef.current = null } }, suppressFocusTooltipRef, longPressTriggeredRef, longPressTimerRef, showHoverTooltipAtElement() { shows++ }, showHoverTooltip() { shows++ }, window: { setTimeout(fn, delay) { timers.set(++id, { fn, delay }); return id }, clearTimeout(key) { timers.delete(key) } }, abilityTooltipData: () => ({ title: 'ability' }), moveTooltipData: () => ({ title: 'move' }), dexSelectedRow: {}, siteLanguage: 'ko', ability: 'ability', move: 'move', openDexAbilityDetail() { navigations++ }, openDexMoveDetail() { navigations++ }, dexDetailHref: () => '#/dex', UiIcon: () => null })
    const binder = owner('bindNavigableTooltip', context)
    context.bindNavigableTooltip = binder
    context.handleNavigableTooltipClick = owner('handleNavigableTooltipClick', context)
    const props = propsFor(anchor, context)
    assert.equal(reads, 0, 'rendering native anchor attributes must not read refs')
    const event = (type = 'mouse', modifiers = {}) => ({ pointerType: type, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 10, top: 0, bottom: 10 }) }, button: 0, defaultPrevented: false, preventDefault() { prevented++ }, stopPropagation() { stopped++ }, ...modifiers })
    props.onFocus(event()); assert.equal(shows, 1)
    props.onClick(event('mouse', { ctrlKey: true })); assert.equal(navigations, 0); assert.equal(prevented, 0)
    for (const modifiers of [{ metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }]) {
      props.onClick(event('mouse', modifiers))
      assert.equal(navigations, 0); assert.equal(prevented, 0)
    }
    props.onClick(event()); assert.equal(navigations, 1); assert.equal(prevented, 1)
    props.onPointerDown(event('touch')); assert.equal([...timers.values()].some(t => t.delay === 420), true)
    props.onFocus(event()); assert.equal(shows, 1, 'touch focus suppressed')
    for (const [key,timer] of [...timers]) if (timer.delay === 420) { timers.delete(key); timer.fn() }
    assert.equal(shows, 2)
    props.onClick(event()); assert.equal(navigations, 1); assert.equal(prevented, 2); assert.equal(stopped, 1)
    props.onPointerUp(); assert.equal([...timers.values()].some(t => t.delay === 0), true)
    for (const [key,timer] of [...timers]) if (timer.delay === 0) { timers.delete(key); timer.fn() }
    props.onFocus(event()); assert.equal(shows, 3)
    props.onPointerDown(event('touch')); props.onPointerCancel(); assert.equal(timers.size, 0)
    props.onPointerDown(event('touch')); props.onPointerLeave(); assert.equal(timers.size, 0)
    props.onMouseLeave(); props.onBlur(); assert.equal(clears, 2)
  }
})
