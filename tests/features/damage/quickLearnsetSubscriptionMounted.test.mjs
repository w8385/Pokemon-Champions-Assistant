import test from 'node:test'
import assert from 'node:assert/strict'
import { act } from 'react'
import { mounted, card } from '../../support/quickLearnsetMounted.mjs'

test('real Quick panel changes attacker from loading to ready on only canonical publication', async () => {
  const fixture = await mounted({ mutant: process.env.QUICK_SUBSCRIPTION_MUTANT === '1' })
  try {
    assert.match(card(fixture, 'attacker').textContent, /폼별 기술 스냅샷 로딩 중/)
    fixture.hold()
    await fixture.settle('rotom')
    assert.doesNotMatch(card(fixture, 'attacker').textContent, /폼별 기술 스냅샷 로딩 중/)
    const input = card(fixture, 'attacker').querySelector('#quick-attacker-move-0')
    assert.equal(input.placeholder, '사용 가능 기술 검색')
    assert.equal(fixture.producer.getFormLearnsetSnapshot('rotom').status, 'ready-verified')
    assert.equal(fixture.counts.get('rotom'), 1)
    fixture.resume()
    await act(async () => input.focus())
    const canonical = fixture.producer.getFormLearnsetSnapshot('rotom').moves[0].name
    assert.ok([...card(fixture, 'attacker').querySelectorAll('.move-autocomplete-item')].some(option => option.textContent.includes(canonical)), `actual ready menu offers ${canonical}`)
  } finally { await fixture.cleanup() }
})

test('real Quick sides keep independent keyed results through late A, B, and return to A', async () => {
  const recorded = ['구 기록', '', '아쿠아제트', '']
  const fixture = await mounted({ moves: recorded })
  try {
    fixture.hold()
    await fixture.change('mega-meowstic', 'garchomp', recorded)
    await fixture.settle('mega-meowstic')
    assert.match(card(fixture, 'attacker').textContent, /폼별 기술 출처 미확인 · 기존 기록 유지/)
    assert.deepEqual([...card(fixture, 'attacker').querySelectorAll('.quick-side-moves input')].map(input => input.value).slice(0, 4), recorded)
    await fixture.settle('rotom')
    assert.match(card(fixture, 'attacker').textContent, /폼별 기술 출처 미확인 · 기존 기록 유지/)
    await fixture.change('rotom', 'garchomp')
    assert.doesNotMatch(card(fixture, 'attacker').textContent, /폼별 기술 스냅샷 로딩 중/)
    assert.match(card(fixture, 'defender').textContent, /폼별 기술 스냅샷 로딩 중/)
    await fixture.settle('garchomp')
    assert.doesNotMatch(card(fixture, 'defender').textContent, /폼별 기술 스냅샷 로딩 중/)
    assert.equal(fixture.counts.get('rotom'), 1)
    assert.equal(fixture.counts.get('garchomp'), 1)
  } finally { await fixture.cleanup() }
})

test('real Quick failure is distinct from missing and retains four historical slots without retry', async () => {
  const original = ['구 기록', '', '아쿠아제트', '']
  const fixture = await mounted({ attacker: 'rotom', defender: 'rotom', moves: original })
  try {
    fixture.hold()
    await fixture.settle('rotom', true)
    const attacker = card(fixture, 'attacker')
    assert.match(attacker.textContent, /폼별 기술 로딩 실패 · 기존 기록 유지/)
    assert.ok([...attacker.querySelectorAll('button')].some(button => button.textContent.includes('다시 시도')))
    assert.deepEqual([...attacker.querySelectorAll('.quick-side-moves input')].map(input => input.value).slice(0, 4), original)
    await fixture.change('rotom', 'rotom', original)
    assert.equal(fixture.counts.get('rotom'), 1)
  } finally { await fixture.cleanup() }
})
