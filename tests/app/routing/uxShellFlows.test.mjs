import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { routeGroups } from '../../../src/app/navigation.ts'
import { withWholeAppMounted } from '../../support/wholeAppMounted.mjs'
const app = readFileSync(new URL('../../../src/App.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../../../src/styles.css', import.meta.url), 'utf8')
const header = readFileSync(new URL('../../../src/app/header.css', import.meta.url), 'utf8')
const speed = readFileSync(new URL('../../../src/features/speedline/SpeedLinePanel.tsx', import.meta.url), 'utf8')

test('dex builder action names builder tab explicitly and slot replacement is confirmed', () => {
  const actions = app.slice(app.indexOf("{lt('빠른 이동')}"), app.indexOf('{dexSelectedMove ? <div className="dex-detail-card">'))
  assert.match(actions, /setSampleWorkbenchTab\('builder'\)/)
  assert.match(actions, /selectedDexPartySlot/)
  assert.match(actions, /confirmPartySlotReplacement/)
  assert.doesNotMatch(actions, /idx === 0 \? \{ \.\.\.member, key/)
})

test('sample save and apply have distinct labels and replacement confirmation', () => {
  assert.match(app, /onClick=\{\(\) => saveCurrentSample\(\(\) => Date\.now\(\)\)\}><UiIcon name="plus"[^>]*\/>\{lt\('샘플 저장'\)\}/)
  assert.match(app, /confirmPartySlotReplacement\(sampleForge, slotIdx/)
  assert.match(app, /confirmPartySlotReplacement\(entry.member, selectedMy/)
})

test('header one row and seven home native destinations', () => {
  const home = app.slice(app.indexOf('home-route-panel'), app.indexOf('home-footer-text-block'))
  assert.match(home, /routeGroups\.map\(group => <section/)
  assert.match(home, /group\.links\.map\(link => <a key=\{link\.href\}/)
  assert.equal(routeGroups.flatMap(group => group.links).length, 7)
  assert.doesNotMatch(home, /<button type="button" className="home-route-card/)
  assert.match(header, /\.header-title-stack\s*\{[^}]*display:\s*flex/)
  assert.match(css, /\.app-shell main a:visited/)
})

test('dex has one editable search with category-scoped results and IME guard', async () => {
  const dex = app.slice(app.indexOf("{mainSection === 'dex' ? <>"), app.indexOf("{dexSelectedMove ? <div className=\"dex-detail-card\">"))
  assert.equal((dex.match(/className="dex-search-autocomplete/g) ?? []).length, 1)
  assert.match(dex, /dexUnifiedSearchComposing/)
  assert.match(dex, /document\.querySelector<HTMLAnchorElement>\('\.dex-browse-card'\)\?\.click\(\)/)
  assert.match(app, /route\.dexSearch/)
  assert.doesNotMatch(app, /React\.useEffect\(\(\) => \{ if \(!dexUnifiedSearchComposing\) setDexSearch\(dexUnifiedSearch\) \}/, 'query mirror must reconcile in its native owner before the committed frame')
  await withWholeAppMounted(async ({ window, act }) => {
    const input = window.document.querySelector('#dex-unified-search')
    assert.ok(input)
    const params = () => new URL(window.location.hash.slice(1), window.location.href).searchParams
    const settled = async predicate => {
      const deadline = Date.now() + 3000
      while (!predicate() && Date.now() < deadline) await act(async () => { await new Promise(resolve => setImmediate(resolve)) })
      assert.ok(predicate(), 'actual Dex query reaches its expected URL and result state')
    }
    const type = async value => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new window.Event('input', { bubbles: true }))
        input.dispatchEvent(new window.Event('change', { bubbles: true }))
      })
    }
    await settled(() => params().get('q') === 'char' && params().get('uq') === 'char')
    assert.equal(input.value, 'char')
    await type('pika')
    await settled(() => params().get('q') === 'pika' && window.document.querySelectorAll('.dex-browse-card').length > 0)
    await act(async () => input.dispatchEvent(new window.CompositionEvent('compositionstart', { bubbles: true })))
    await type('pi')
    await act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true })))
    assert.equal(params().get('q'), 'pika')
    assert.equal(params().get('sel'), null)
    await act(async () => input.dispatchEvent(new window.CompositionEvent('compositionend', { bubbles: true })))
    await settled(() => params().get('q') === 'pi' && params().get('uq') === 'pi')
    await act(async () => {
      window.history.pushState(null, '', '#/dex?dexTab=pokemon&q=rotom&uq=rotom')
      window.dispatchEvent(new window.PopStateEvent('popstate'))
    })
    await settled(() => input.value === 'rotom' && params().get('q') === 'rotom')
  }, { route: '#/dex?dexTab=pokemon&q=pikachu&uq=char' })
})

test('speed secondary filters are direct controls after reference stats and before rows', () => {
  const ref = speed.indexOf('className="speed-line-reference-stat"')
  const filters = speed.indexOf('className="speed-line-controls speed-line-secondary-filters"')
  const list = speed.indexOf('className="speed-line-list"')
  assert.ok(ref > 0 && filters > ref && list > filters)
  assert.match(speed.slice(filters - 6, filters), /<div /)
})
