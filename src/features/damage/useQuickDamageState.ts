import { calculateQuickDamage } from './calculateQuickDamage'
import { prepareQuickDamageInput } from './prepareQuickDamageInput'
import { readQuickStandalone, writeQuickStandalone } from '../../adapters/persistence/quickDamage'
import { filterSpeciesOptions } from '../../shared/search/speciesOptions'
import type { SharedPoolState } from '../../adapters/catalog/learnsetState'

import { QuickSide, QuickConditions, quickBlank, quickDefaultConditions, quickSide, restoredComparisonSide, quickStat, quickMoveConditionKey, quickMoveHits, quickMoveValues, quickStatused } from './quickModel.ts'

import { heldAbilityError } from '../../shared/display/abilityPresentation.ts'

import { megaStoneForKey, heldItemError } from '../../shared/display/itemPresentation.ts'
import { searchDisplayLabel } from '../../shared/display/formatters.ts'
import { rows, indexByKey } from '../../adapters/catalog/roster.ts'
import { translateText } from '../../shared/display/translation.ts'


import { isChoiceScarfItem } from '../../domain/battle/statProjection.ts'

import { deriveAutoWeatherFromAbilities, deriveAutoTerrainFromAbilities } from '../../domain/battle/moveEffects.ts'
import React from 'react'

import { classifyHeldItem, isCalculableHeldItem } from '../../domain/champions/itemIdentity'


import { quickStatNature } from '../../domain/battle/quickDamageState'

import { readDraft, writeDraft } from '../../adapters/persistence/comparisonDraftState'
import { natureMultiplier } from '../../domain/champions/buildRules'

import { soleAbilityForSelectedSpecies } from '../../domain/party/singleOpponentRegistration'
import { pairTarget, resetPairAssumptions } from '../../domain/party/comparisonPairState'
import { effectiveComparisonSpeed } from '../../domain/battle/unifiedComparisonSpeed'
import { compareSpeedVisual } from '../../domain/battle/speedVisual'



import { getSpeedAbility, speedActivationAllowed } from '../../domain/battle/speed/speedAbilities'


import { getFormLearnsetSnapshot, getFormLearnsetServerSnapshot, subscribeFormLearnsets, requestFormLearnset } from '../../domain/champions/sharedLearnsets'

import { applySpeedModifiers, applySpeedStage } from '../../domain/battle/speed/speedModifiers'
import { resolveFormAbility } from '../../domain/champions/abilityIdentity'

import type { DamageTerrain, DamageWeather } from '../../domain/battle/battleConditions'

import type { Row } from '../../domain/champions/rosterModel'


import { abilityDescriptionFor, loadMoveMetaByName } from '../../adapters/catalog/data'
import type { QuickDamageProps } from './QuickDamagePanel'

export type QuickMoveSelection = { side: 'attacker' | 'defender'; index: number }

export function firstQuickMoveSelection(
  attackerMoves: readonly string[],
  defenderMoves: readonly string[],
  preferredSide: QuickMoveSelection['side'] = 'attacker',
): QuickMoveSelection {
  const preferredMoves = preferredSide === 'attacker' ? attackerMoves : defenderMoves
  const preferredIndex = preferredMoves.findIndex(Boolean)
  if (preferredIndex >= 0) return { side: preferredSide, index: preferredIndex }
  const fallbackSide = preferredSide === 'attacker' ? 'defender' : 'attacker'
  const fallbackMoves = fallbackSide === 'attacker' ? attackerMoves : defenderMoves
  const fallbackIndex = fallbackMoves.findIndex(Boolean)
  return fallbackIndex >= 0 ? { side: fallbackSide, index: fallbackIndex } : { side: 'attacker', index: 0 }
}

export function useQuickDamageState({ language, initialSides, comparisonSlots, comparisonMode = false, onDraftIdentity, onOpponentSpecies, opponentResetRevision = 0, movesForSpecies }: QuickDamageProps) {
const lt = (text: string) => translateText(language, text)

  const [standaloneRead] = React.useState(() => comparisonMode
    ? { value: {}, error: false }
    : readQuickStandalone(() => window.localStorage))
  const saved = standaloneRead.value
  const standaloneWriteBlocked = React.useRef(standaloneRead.error)
  const [standaloneStorageFailed, setStandaloneStorageFailed] = React.useState(standaloneRead.error)
  const [attacker, setAttacker] = React.useState(() => {
    const seed = initialSides?.[0]
    const side = seed ? restoredComparisonSide(seed, 'attacker', comparisonSlots?.[0] ?? 0).side : quickSide(saved.attacker, saved.conditions as Record<string, unknown> ?? {}, true)
    if (!comparisonMode && typeof saved.move === 'string' && !(saved.attacker && typeof saved.attacker === 'object' && 'moves' in saved.attacker)) side.moves[0] = saved.move
    return side
  })
  const [defender, setDefender] = React.useState(() => initialSides?.[1] ? restoredComparisonSide(initialSides[1], 'defender', comparisonSlots?.[1] ?? 0).side : quickSide(saved.defender, saved.conditions as Record<string, unknown> ?? {}))
  const [configuredConditions, setConditions] = React.useState<QuickConditions>(() => {
    const input = !comparisonMode && saved.conditions && typeof saved.conditions === 'object' ? saved.conditions as Record<string, unknown> : {}
    const defaults = quickDefaultConditions()
    return { ...defaults, weather: ['none','sun','rain','sand','snow'].includes(String(input.weather)) ? input.weather as DamageWeather : 'none', terrain: ['none','electric','grassy','psychic','misty'].includes(String(input.terrain)) ? input.terrain as DamageTerrain : 'none', moveHits: quickMoveHits(input.moveHits), moveValues: quickMoveValues(input.moveValues), critical: input.critical === true, typeChangeStab: input.typeChangeStab !== false, gravity: input.gravity === true }
  })
  // The two cards own the field projection; persisted/manual conditions remain separate.
  const [manualFields, setManualFields] = React.useState(() => {
    const previous = !comparisonMode && saved.manualFields && typeof saved.manualFields === 'object' ? saved.manualFields as Record<string, unknown> : null
    return { weather: previous ? previous.weather === true : configuredConditions.weather !== 'none', terrain: previous ? previous.terrain === true : configuredConditions.terrain !== 'none' }
  })
  const ownAbility = resolveFormAbility(indexByKey.get(attacker.key), attacker.ability, abilityDescriptionFor, rows).slug ?? ''
  const opposingAbility = resolveFormAbility(indexByKey.get(defender.key), defender.ability, abilityDescriptionFor, rows).slug ?? ''
  const conditions: QuickConditions = { ...configuredConditions,
    weather: manualFields.weather ? configuredConditions.weather : deriveAutoWeatherFromAbilities(ownAbility, opposingAbility),
    terrain: manualFields.terrain ? configuredConditions.terrain : deriveAutoTerrainFromAbilities(ownAbility, opposingAbility) }
  const [attackerSearch, setAttackerSearch] = React.useState('')
  const [defenderSearch, setDefenderSearch] = React.useState('')
  const getAttackerSnapshot = React.useCallback(() => getFormLearnsetSnapshot(attacker.key), [attacker.key])
  const getDefenderSnapshot = React.useCallback(() => getFormLearnsetSnapshot(defender.key), [defender.key])
  const attackerSnapshot = React.useSyncExternalStore(subscribeFormLearnsets, getAttackerSnapshot, getFormLearnsetServerSnapshot)
  const defenderSnapshot = React.useSyncExternalStore(subscribeFormLearnsets, getDefenderSnapshot, getFormLearnsetServerSnapshot)
  const pools = React.useMemo<Record<string, SharedPoolState>>(() => {
    const result: Record<string, SharedPoolState> = {}
    for (const [key, snapshot] of [[attacker.key, attackerSnapshot], [defender.key, defenderSnapshot]] as const) {
      if (!key || snapshot.status === 'idle') continue
      result[key] = {
        status: snapshot.status,
        ...(snapshot.status === 'ready-verified' ? { primaryId: snapshot.primaryId } : {}),
        moves: snapshot.moves.map(move => ({ ...move })),
        moveIds: [...snapshot.moveIds],
        provenance: { ...snapshot.provenance },
      }
    }
    return result
  }, [attacker.key, defender.key, attackerSnapshot, defenderSnapshot])
  const [activeSlot, setActiveSlot] = React.useState<{ side: 'attacker' | 'defender'; index: number } | null>(null)
  const [drafts, setDrafts] = React.useState<Record<string, string>>({})
  const [selected, setSelected] = React.useState<QuickMoveSelection>(() => firstQuickMoveSelection(attacker.moves, defender.moves))
  const [modalSide, setModalSide] = React.useState<'attacker' | 'defender' | null>(null)
  const [modalKey, setModalKey] = React.useState('')
  const [dirty, setDirty] = React.useState<Record<'attacker' | 'defender', ReadonlySet<string>>>(() => ({ attacker: initialSides ? restoredComparisonSide(initialSides[0], 'attacker', comparisonSlots?.[0] ?? 0).dirty : new Set(), defender: initialSides ? restoredComparisonSide(initialSides[1], 'defender', comparisonSlots?.[1] ?? 0).dirty : new Set() }))
  const [draftStorageFailed, setDraftStorageFailed] = React.useState(false)
  const markDirty = (side: 'attacker' | 'defender', field: string) => setDirty(prev => prev[side].has(field) ? prev : ({ ...prev, [side]: new Set([...prev[side], field]) }))
  // A saved seed or slot change belongs to one card; never remount both cards.
  const seedFingerprint = initialSides?.map((seed, index) => `${comparisonSlots?.[index] ?? 0}:${JSON.stringify(seed)}`) as [string, string] | undefined
  const seed0 = seedFingerprint?.[0], seed1 = seedFingerprint?.[1]
  const [receipt, setReceipt] = React.useState(() => ({
    seeds: [seed0, seed1] as [string | undefined, string | undefined],
    targets: [pairTarget(comparisonSlots?.[0] ?? 0, attacker), pairTarget(comparisonSlots?.[1] ?? 0, defender)] as [string, string],
    mode: comparisonMode && Boolean(initialSides),
    revision: 0,
  }))
  const [identityNotice, setIdentityNotice] = React.useState(() => ({
    sequence: 0,
    entries: comparisonMode && initialSides ? (['attacker', 'defender'] as const)
      .filter(side => dirty[side].has('key'))
      .map(side => [side, side === 'attacker' ? attacker.key : defender.key] as const) : [],
  }))
  const notifyDraftIdentity = React.useEffectEvent((side: 'attacker' | 'defender', key: string) => onDraftIdentity?.(side, key))
  React.useEffect(() => {
    for (const [side, key] of identityNotice.entries) notifyDraftIdentity(side, key)
  }, [identityNotice])
  const lastDraftWrite = React.useRef('')
  const clearSideUI = (side: 'attacker' | 'defender') => {
    setDrafts(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.startsWith(`${side}-`))))
    setActiveSlot(prev => prev?.side === side ? null : prev)
    setModalSide(prev => prev === side ? null : prev)
  }
  const selectedMoves = selected.side === 'attacker' ? attacker.moves : defender.moves
  if (!selectedMoves[selected.index]) {
    const next = firstQuickMoveSelection(attacker.moves, defender.moves, selected.side)
    if (next.side !== selected.side || next.index !== selected.index) setSelected(next)
  }
  const activeComparison = comparisonMode && Boolean(initialSides)
  if (receipt.mode !== activeComparison || (activeComparison && (receipt.seeds[0] !== seed0 || receipt.seeds[1] !== seed1)) || receipt.revision !== opponentResetRevision) {
    let nextAttacker = attacker, nextDefender = defender
    let nextDirty = dirty
    let targets = receipt.targets
    const notices: (readonly ['attacker' | 'defender', string])[] = []
    if (activeComparison && initialSides) {
      const changed = (['attacker', 'defender'] as const).map((side, index) =>
        receipt.seeds[index] !== seedFingerprint?.[index]
          ? restoredComparisonSide(initialSides[index], side, comparisonSlots?.[index] ?? 0) : null)
      targets = [pairTarget(comparisonSlots?.[0] ?? 0, changed[0]?.side ?? attacker), pairTarget(comparisonSlots?.[1] ?? 0, changed[1]?.side ?? defender)]
      const pairChanged = targets.some((target, index) => target !== receipt.targets[index])
      if (pairChanged) {
        setConditions(quickDefaultConditions())
        setManualFields({ weather: false, terrain: false })
        setModalSide(null)
        nextAttacker = resetPairAssumptions(nextAttacker, initialSides[0], dirty.attacker)
        nextDefender = resetPairAssumptions(nextDefender, initialSides[1], dirty.defender)
      }
      for (const [index, side] of (['attacker', 'defender'] as const).entries()) {
        const restored = changed[index]
        if (!restored) continue
        const next = pairChanged ? resetPairAssumptions(restored.side, initialSides[index], restored.dirty) : restored.side
        if (side === 'attacker') { nextAttacker = next; setAttackerSearch('') }
        else { nextDefender = next; setDefenderSearch('') }
        nextDirty = { ...nextDirty, [side]: restored.dirty }
        notices.push([side, restored.dirty.has('key') ? next.key : ''])
        clearSideUI(side)
        if (selected.side === side) setSelected({ side, index: Math.max(0, initialSides[index].moves.findIndex(Boolean)) })
      }
      if (opponentResetRevision && receipt.revision !== opponentResetRevision) {
        nextAttacker = resetPairAssumptions(nextAttacker, initialSides[0], dirty.attacker)
        nextDefender = resetPairAssumptions(initialSides[1] as QuickSide, initialSides[1], new Set())
        nextDirty = { ...nextDirty, defender: new Set() }
        setDefenderSearch('')
        setModalSide(null)
        clearSideUI('defender')
        setConditions(quickDefaultConditions())
        setManualFields({ weather: false, terrain: false })
        targets = [pairTarget(comparisonSlots?.[0] ?? 0, initialSides[0]), pairTarget(comparisonSlots?.[1] ?? 0, initialSides[1])]
        if (selected.side === 'defender') setSelected({ side: 'attacker', index: 0 })
      }
    }
    if (nextAttacker !== attacker) setAttacker(nextAttacker)
    if (nextDefender !== defender) setDefender(nextDefender)
    if (nextDirty !== dirty) setDirty(nextDirty)
    if (notices.length) setIdentityNotice(prev => ({ sequence: prev.sequence + 1, entries: notices }))
    setReceipt({ seeds: activeComparison ? [seed0, seed1] : receipt.seeds, targets, mode: activeComparison, revision: opponentResetRevision })
  }

  const opener = React.useRef<HTMLElement | null>(null)
  const [, refreshMeta] = React.useState(0)
  const [moveMetaReady, setMoveMetaReady] = React.useState(false)
  React.useEffect(() => {
    if (comparisonMode || standaloneWriteBlocked.current) return
    const written = writeQuickStandalone(() => window.localStorage, { attacker, defender, conditions: configuredConditions, manualFields })
    setStandaloneStorageFailed(!written)
  }, [attacker, defender, configuredConditions, manualFields, comparisonMode])
  React.useEffect(() => {
    if (!comparisonMode || !initialSides || !comparisonSlots) {
      lastDraftWrite.current = ''
      return
    }
    const signature = JSON.stringify([comparisonSlots, initialSides, attacker, defender, [...dirty.attacker], [...dirty.defender]])
    if (lastDraftWrite.current === signature) return
    const legacyOwnSpeciesDraft = readDraft(() => window.localStorage, 'attacker', comparisonSlots[0], initialSides[0])?.dirty.has('key')
    const ownKept = legacyOwnSpeciesDraft && !dirty.attacker.size ? true : writeDraft(() => window.localStorage, 'attacker', comparisonSlots[0], initialSides[0], attacker, dirty.attacker)
    const otherKept = writeDraft(() => window.localStorage, 'defender', comparisonSlots[1], initialSides[1], defender, dirty.defender)
    if (ownKept && otherKept) lastDraftWrite.current = signature
    setDraftStorageFailed(!(ownKept && otherKept))
  }, [comparisonMode, seed0, seed1, attacker, defender, dirty, initialSides, comparisonSlots])
  React.useEffect(() => {
    if (attacker.key) void requestFormLearnset(attacker.key).catch(() => undefined)
    if (defender.key && defender.key !== attacker.key) void requestFormLearnset(defender.key).catch(() => undefined)
  }, [attacker.key, defender.key])
  React.useEffect(() => { let active = true; void loadMoveMetaByName().then(() => { if (active) { refreshMeta(n => n + 1); setMoveMetaReady(true) } }); return () => { active = false } }, [])
  const attackingRow = indexByKey.get(attacker.key)
  const defendingRow = indexByKey.get(defender.key)
  const scarfFor = (entry: QuickSide) => isChoiceScarfItem(entry.item)
  const abilityFor = (entry: QuickSide, row: Row | undefined) => getSpeedAbility(row ? resolveFormAbility(row, entry.ability, abilityDescriptionFor, rows).slug ?? '' : '')
  const abilityPermitted = (entry: QuickSide, row: Row | undefined) => Boolean(abilityFor(entry, row) && speedActivationAllowed(resolveFormAbility(row, entry.ability, abilityDescriptionFor, rows).slug ?? '', { weather: conditions.weather, terrain: conditions.terrain, item: entry.item, scarf: scarfFor(entry), statused: quickStatused(entry) }))
  const speedFor = (entry: QuickSide, row: Row | undefined, scarf: boolean, ability: 1 | 1.5 | 2 = 1) => {
    if (!row) return null
    const itemStatus = classifyHeldItem(entry.key, entry.item)
    const itemMultiplier = itemStatus.canonical === 'くろいてっきゅう' ? 0.5 : 1
    if (!isCalculableHeldItem(entry.key, entry.item) || heldAbilityError(entry.key, entry.ability, language)) return { value: null, reason: heldItemError(entry.key, entry.item, language) || heldAbilityError(entry.key, entry.ability, language) }
    if (scarf && itemStatus.requiredStone) return { value: null, reason: lt('메가폼은 메가스톤이 필요하여 스카프를 사용할 수 없습니다.') }
    if (entry.speedAbilityActive && entry.ability === 'unburden' && scarf) return { value: null, reason: lt('곡예 발동에는 현재 지닌 도구가 없어야 합니다.') }
    const actual = entry.actual.speed
    if (actual !== undefined) {
      const value = quickStat(entry, row, 'speed')
      if (value === null) return { value: null, reason: lt('실수치는 1~999의 정수로 입력하세요.') }
      if (scarf && row.key.startsWith('mega-')) return { value: null, reason: lt('메가폼은 메가스톤이 필요하여 스카프를 사용할 수 없습니다.') }
      if (scarf && entry.ability === 'unburden' && ability !== 1) return { value: null, reason: lt('곡예 발동에는 현재 지닌 도구가 없어야 합니다.') }
      return { value: applySpeedModifiers(applySpeedStage(value, entry.speedStage), { scarf, abilityMultiplier: ability, itemMultiplier }), reason: null }
    }
    const comparisonNature = quickStatNature(entry, 'speed', natureMultiplier(entry.nature, 'speed'))
    return effectiveComparisonSpeed(row, entry.evs.speed, comparisonNature, entry.speedStage, scarf, ability, entry.ability, itemMultiplier)
  }
  const mySpeedResult = speedFor(attacker, attackingRow, scarfFor(attacker), attacker.speedAbilityActive && abilityPermitted(attacker, attackingRow) ? abilityFor(attacker, attackingRow)!.multiplier : 1)
  const oppSpeedResult = speedFor(defender, defendingRow, scarfFor(defender), defender.speedAbilityActive && abilityPermitted(defender, defendingRow) ? abilityFor(defender, defendingRow)!.multiplier : 1)
  const calculate = (direction: 'attacker' | 'defender', name: string, slot = 0) => {
    const conditionKey = quickMoveConditionKey(direction, slot, name)
    return calculateQuickDamage(prepareQuickDamageInput({ source: direction === 'attacker' ? attacker : defender, target: direction === 'attacker' ? defender : attacker, name, conditions, pools, language, hitCount: conditions.moveHits[conditionKey] ?? null, conditionalValue: conditions.moveValues[conditionKey], sourceSpeed: direction === 'attacker' ? mySpeedResult?.value : oppSpeedResult?.value, targetSpeed: direction === 'attacker' ? oppSpeedResult?.value : mySpeedResult?.value }))
  }
  const setSide = (side: 'attacker' | 'defender', updater: (prev: QuickSide) => QuickSide) => side === 'attacker' ? setAttacker(updater) : setDefender(updater)
  const selectSide = (side: 'attacker' | 'defender', key: string) => {
    if (comparisonMode && side === 'attacker') return
    if (comparisonMode && side === 'defender' && onOpponentSpecies) {
      onOpponentSpecies?.(key)
      setDefenderSearch('')
      window.setTimeout(() => document.getElementById('quick-defender')?.focus(), 0)
      return
    }
    if (key === (side === 'attacker' ? attacker.key : defender.key)) { if (!comparisonMode && side === 'attacker') window.setTimeout(() => document.getElementById('quick-defender')?.focus(), 0); return }
    setModalSide(null)
    clearSideUI(side)
    if (comparisonMode) {
      setConditions(quickDefaultConditions())
      setManualFields({ weather: false, terrain: false })
      setAttacker(prev => resetPairAssumptions(prev, initialSides![0], dirty.attacker))
      setDefender(prev => resetPairAssumptions(prev, initialSides![1], dirty.defender))
      setReceipt(prev => ({ ...prev, targets: prev.targets.map((target, index) => index === (side === 'attacker' ? 0 : 1) ? pairTarget(comparisonSlots?.[index] ?? 0, { key }) : target) as [string, string] }))
    }
    if (comparisonMode && key === initialSides?.[side === 'attacker' ? 0 : 1].key) {
      if (side === 'attacker') setAttacker({ ...initialSides[0] }); else setDefender({ ...initialSides[1] })
      setDirty(prev => ({ ...prev, [side]: new Set() }))
      onDraftIdentity?.(side, '')
      if (side === 'attacker') setAttackerSearch(''); else setDefenderSearch('')
      return
    }
    const next = { ...quickBlank(), key, ability: soleAbilityForSelectedSpecies(indexByKey.get(key)), item: megaStoneForKey(key) ?? '', moves: side === 'attacker' && comparisonMode ? Array.from({ length: 4 }, (_, index) => movesForSpecies?.(key)?.[index] ?? '') : ['', '', '', ''] }
    if (comparisonMode) setDirty(prev => ({ ...prev, [side]: new Set(['key']) }))
    onDraftIdentity?.(side, key)
    if (side === 'attacker') { setAttacker(next); setAttackerSearch(''); setSelected({ side: 'attacker', index: 0 }) }
    else { setDefender(next); setDefenderSearch('') }
    if (!comparisonMode && side === 'attacker') window.setTimeout(() => document.getElementById('quick-defender')?.focus(), 0)
  }
  const searchOptions = (query: string) => query.trim() ? filterSpeciesOptions(query, { includeMega: true, allowLoose: false }).slice(0, 12).map(option => ({ key: option.key, label: searchDisplayLabel(option.key, language), sprite: indexByKey.get(option.key)?.sprite })) : []
  const speedVisual = compareSpeedVisual(mySpeedResult?.value, oppSpeedResult?.value)
  return { model: { attacker, defender, attackingRow, defendingRow, conditions, manualFields, pools, selected, attackerSearch, defenderSearch, drafts, activeSlot, dirty, draftStorageFailed, standaloneStorageFailed, moveMetaReady, mySpeedResult, oppSpeedResult, speedVisual, modalSide, modalKey, abilityFor, abilityPermitted, calculate, searchOptions }, commands: { setAttacker, setDefender, setConditions, setManualFields, setAttackerSearch, setDefenderSearch, setActiveSlot, setDrafts, setSelected, setModalSide, setModalKey, setDirty, setDraftStorageFailed, setSide, markDirty, selectSide, opener } }
}
