import test from 'node:test'
import assert from 'node:assert/strict'
import { mounted, card } from '../../support/quickLearnsetMounted.mjs'

test('Quick A→C keeps pending B load and caches A by its original key', async () => {
  const fixture = await mounted({ attacker: 'rotom', defender: 'garchomp' })
  try {
    fixture.hold()
    await fixture.change('cinderace', 'garchomp')
    await fixture.settle('garchomp')
    await fixture.settle('rotom')
    await fixture.settle('cinderace')
    assert.doesNotMatch(card(fixture, 'attacker').textContent, /폼별 기술 스냅샷 로딩 중/)
    for (const key of ['rotom', 'garchomp', 'cinderace']) assert.equal(fixture.producer.getFormLearnsetSnapshot(key).status, 'ready-verified', key)
    await fixture.change('rotom', 'garchomp')
    assert.doesNotMatch(card(fixture, 'attacker').textContent, /폼별 기술 스냅샷 로딩 중/)
    for (const key of ['rotom', 'garchomp', 'cinderace']) assert.equal(fixture.counts.get(key), 1)
  } finally { await fixture.cleanup() }
})

test('Quick A→B→A never strands either pending pool or reissues a pending load', async () => {
  const fixture = await mounted({ attacker: 'rotom', defender: 'garchomp' })
  try {
    fixture.hold()
    assert.equal(fixture.producer.getFormLearnsetSnapshot('rotom').status, 'loading')
    const firstA = fixture.producer.requestFormLearnset('rotom')
    await fixture.change('garchomp', 'garchomp')
    await fixture.change('rotom', 'garchomp')
    assert.equal(fixture.producer.requestFormLearnset('rotom'), firstA)
    await fixture.settle('rotom')
    await fixture.settle('garchomp')
    assert.doesNotMatch(card(fixture, 'attacker').textContent, /폼별 기술 스냅샷 로딩 중/)
    assert.doesNotMatch(card(fixture, 'defender').textContent, /폼별 기술 스냅샷 로딩 중/)
    assert.equal(fixture.producer.getFormLearnsetSnapshot('rotom').status, 'ready-verified')
    assert.equal(fixture.producer.getFormLearnsetSnapshot('garchomp').status, 'ready-verified')
    assert.equal(fixture.counts.get('rotom'), 1)
    assert.equal(fixture.counts.get('garchomp'), 1)
  } finally { await fixture.cleanup() }
})
