import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveDamageModifiers } from '../../../src/domain/battle/modifierRules.ts'

const baseParams = {
  attackerAbility: '', attackerAllyAbility: '', defenderAllyAbility: '',
  attackerItem: '', defenderAbility: '', defenderItem: '', defenderKey: 'garchomp',
  moveName: '검증용', moveMeta: { power: 80, category: 'physical' },
  baseMoveType: 'normal', moveType: 'normal', movePower: 80, mode: 'physical',
  effectiveness: 1, attackStage: 0, defenseStage: 0,
  attackerTypes: ['normal'], defenderTypes: ['normal'], format: 'Singles',
  burned: false, attackerLowHp: false, targetPoisoned: false, defenderFullHp: false,
  movedAfterTarget: false, faintedAllies: 0, rivalryMode: 'neutral',
  parentalBond: false, defenderStatused: false, electromorphosisCharged: false,
  weather: 'none', terrain: 'none', reflect: false, lightScreen: false,
  auroraVeil: false, friendGuard: false, critical: false,
}

const modifiers = patch => resolveDamageModifiers({ ...baseParams, ...patch })

test('Choice Band raises only physical Attack by 1.5x for every supported label', () => {
  for (const attackerItem of ['こだわりハチマキ', '구애머리띠', 'Choice Band']) {
    const physical = modifiers({ attackerItem })
    const special = modifiers({ attackerItem, mode: 'special', moveMeta: { power: 80, category: 'special' } })
    assert.equal(physical.attackMultiplier, 1.5, attackerItem)
    assert.ok(physical.notes.includes('구애머리띠'), attackerItem)
    assert.equal(special.attackMultiplier, 1, attackerItem)
  }
})

test('Choice Specs raises only special Attack by 1.5x for every supported label', () => {
  for (const attackerItem of ['こだわりメガネ', '구애안경', 'Choice Specs']) {
    const special = modifiers({ attackerItem, mode: 'special', moveMeta: { power: 80, category: 'special' } })
    const physical = modifiers({ attackerItem })
    assert.equal(special.attackMultiplier, 1.5, attackerItem)
    assert.ok(special.notes.includes('구애안경'), attackerItem)
    assert.equal(physical.attackMultiplier, 1, attackerItem)
  }
})

test('Assault Vest raises only special Defense by 1.5x for every supported label', () => {
  for (const defenderItem of ['とつげきチョッキ', '돌격조끼', 'Assault Vest']) {
    const special = modifiers({ defenderItem, mode: 'special', moveMeta: { power: 80, category: 'special' } })
    const physical = modifiers({ defenderItem })
    assert.equal(special.defenseMultiplier, 1.5, defenderItem)
    assert.ok(special.notes.includes('돌격조끼'), defenderItem)
    assert.equal(physical.defenseMultiplier, 1, defenderItem)
  }
})
