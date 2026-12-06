import { rows, indexByKey } from '../../adapters/catalog/roster'
import { itemDescriptionFor, moveDescriptionFor, abilityDescriptionFor, resolveItemInfo, MOVE_META_BY_NAME } from '../../adapters/catalog/data'
import { getDexGameMoveNames } from '../../domain/champions/dexGameMoveIndex'
import { getMoveMetadata } from '../../domain/champions/moveMetadata'
import { moveNameCandidates } from '../../domain/battle/moveAliases'
import { abilityAliases, abilityIndex } from '../../domain/champions/abilityIdentity'
import { requiredMegaStone } from '../../domain/champions/itemIdentity'
import { CHAMPIONS_ITEM_OPTIONS, type ChampionsItem } from '../../domain/champions/championsItems'
import { canonicalChampionsItemName, displayItemLabel, matchesLooseQuery } from '../../shared/display/itemPresentation'
import { normalizeSearchText } from '../../shared/search/pokemonSearch'
import { filterSpeciesOptions } from '../../shared/search/speciesOptions'
import { searchMoves } from '../../shared/search/moveSearch'
import { byDisplayName } from '../../shared/search/displayOrder'
import { dexSelectionId, parseDexSelectionId, localizedDexText } from './helpers'
import type { DexResultItem, DexSearchMode } from '../../app/types'
import type { SiteLanguage } from '../../shared/localization/siteLanguage'

export function filterDexItemOptions(query: string, language: SiteLanguage) {
  const stones = [...new Set(rows.map(row => requiredMegaStone(row.key)).filter((item): item is string => Boolean(item)))]
  const items = [...CHAMPIONS_ITEM_OPTIONS, ...stones]
  const normalizeItemSearch = (value: string) => normalizeSearchText(value.normalize('NFKC'))
  const needle = normalizeItemSearch(query)
  const matches = !needle ? items : items.filter(item => {
    const entry = itemDescriptionFor(item)
    return [item, displayItemLabel(item, language), entry?.nameKo, entry?.nameEn, entry?.nameJa]
      .some(name => name && normalizeItemSearch(name).includes(needle))
  })
  return byDisplayName(matches, item => {
    const entry = itemDescriptionFor(item)
    return (language === 'ko' ? entry?.nameKo : language === 'en' ? entry?.nameEn : entry?.nameJa) || displayItemLabel(item, language)
  }, item => item, language)
}

function moveSearchCandidates(name: string) {
  const candidates = moveNameCandidates(name)
  return Array.from(new Set(candidates.flatMap((entry) => [entry, normalizeSearchText(entry)])))
}

function dexMoveIndex() {
  const grouped = new Map<string, string[]>()
  for (const raw of new Set([...getDexGameMoveNames(), ...Object.keys(MOVE_META_BY_NAME)])) {
    const canonical = getMoveMetadata(raw)?.canonicalName ?? raw
    grouped.set(canonical, [...(grouped.get(canonical) ?? []), raw])
  }
  return [...grouped].map(([name, aliases]) => ({
    key: name, name, meta: getMoveMetadata(name)!.meta,
    candidates: Array.from(new Set(aliases.flatMap(moveSearchCandidates))),
  }))
}

export function filterDexMoveOptions(query: string, options?: { allowLoose?: boolean }) {
  const allowLoose = options?.allowLoose ?? true
  const index = dexMoveIndex()
  if (!query.trim()) return byDisplayName(index.map(entry => ({ key: entry.key, name: entry.name, meta: entry.meta })), entry => entry.name, entry => entry.key)
  const ranked = searchMoves(index, query, { allowLoose, names: entry => ({ ...moveDescriptionFor(entry.name), aliases: entry.candidates }) })
  return ranked.map(entry => ({ key: entry.key, name: entry.name, meta: entry.meta }))
}

function abilitySearchCandidates(abilityKey: string, abilityKo: string) {
  const row = rows.find(entry => entry.abilities.includes(abilityKey))
  return row ? abilityAliases(row, abilityKey, abilityDescriptionFor).flatMap(alias => [alias, normalizeSearchText(alias)]) : [abilityKey, abilityKo]
}

export function filterDexAbilityOptions(query: string, options?: { allowLoose?: boolean }) {
  const allowLoose = options?.allowLoose ?? true
  const normalized = normalizeSearchText(query.trim())
  const entries = [...abilityIndex(rows, abilityDescriptionFor).byKey.values()].map((entry) => ({ ...entry, pokemonKeys: [...entry.pokemonKeys].sort((a, b) => a.localeCompare(b, 'ko')) }))
  if (!normalized) return byDisplayName(entries, entry => entry.koLabel, entry => entry.key)
  return entries
    .map((entry) => {
      const score = abilitySearchCandidates(entry.key, entry.koLabel).reduce((best, candidate) => {
        if (candidate === normalized) return Math.min(best, 0)
        if (candidate.startsWith(normalized)) return Math.min(best, 1)
        if (candidate.includes(normalized)) return Math.min(best, 2)
        if (allowLoose && matchesLooseQuery(candidate, normalized)) return Math.min(best, 3)
        return best
      }, Number.POSITIVE_INFINITY)
      return Number.isFinite(score) ? { ...entry, score } : null
    })
    .filter((entry): entry is { key: string; koLabel: string; pokemonKeys: string[]; score: number } => Boolean(entry))
    .sort((a, b) => a.score - b.score || a.koLabel.localeCompare(b.koLabel, 'ko'))
}

export const ABILITY_INDEX = abilityIndex(rows)

export function buildDexAllResults(deferredDexUnifiedSearch: string, siteLanguage: SiteLanguage): DexResultItem[] {
    const unifiedQuery = deferredDexUnifiedSearch.trim()
    if (!unifiedQuery) return []
    const speciesOptions = filterSpeciesOptions(unifiedQuery, { includeMega: true, allowLoose: false })
    const moveOptions = filterDexMoveOptions(unifiedQuery, { allowLoose: false })
    const abilityOptions = filterDexAbilityOptions(unifiedQuery, { allowLoose: false })
    const itemOptions = filterDexItemOptions(unifiedQuery, siteLanguage)
    const pokemonResults: Extract<DexResultItem, { kind: 'pokemon' }>[] = speciesOptions
      .map((option, idx) => {
        const row = indexByKey.get(option.key)
        return row ? { id: dexSelectionId('pokemon', option.key), kind: 'pokemon' as const, key: option.key, row, score: idx + 0 } : null
      })
      .filter((entry): entry is Extract<DexResultItem, { kind: 'pokemon' }> => entry !== null)
    const moveResults: Extract<DexResultItem, { kind: 'move' }>[] = moveOptions.map((option, idx) => ({ id: dexSelectionId('move', option.key), kind: 'move' as const, key: option.key, name: option.name, meta: option.meta, score: idx + 0.15 }))
    const abilityResults: Extract<DexResultItem, { kind: 'ability' }>[] = abilityOptions.map((option, idx) => ({ id: dexSelectionId('ability', option.key), kind: 'ability' as const, key: option.key, koLabel: option.koLabel, pokemonKeys: option.pokemonKeys, score: idx + 0.3 }))
    const itemResults: Extract<DexResultItem, { kind: 'item' }>[] = itemOptions.map((item, idx) => {
      const itemText = localizedDexText(itemDescriptionFor(item), siteLanguage)
      return { id: dexSelectionId('item', item), kind: 'item' as const, key: item, item, previewText: itemText?.summary || itemText?.detail || '', score: idx + 0.45 }
    })
    return ([...pokemonResults, ...moveResults, ...abilityResults, ...itemResults] as DexResultItem[])
      .sort((a, b) => a.score - b.score || a.kind.localeCompare(b.kind) || a.key.localeCompare(b.key, 'ko'))
}

export function resolveDexSelectedResult(dexSelectedValue: string | null, dexSearchMode: DexSearchMode): DexResultItem | null {
    if (!dexSelectedValue) return null
    const parsed = parseDexSelectionId(dexSelectedValue)
    const kind = parsed?.kind ?? dexSearchMode
    const key = parsed?.key ?? dexSelectedValue
    if (kind !== dexSearchMode) return null
    if (kind === 'pokemon') {
      const row = indexByKey.get(key)
      return row ? { id: dexSelectionId(kind, key), kind, key, row, score: 0 } : null
    }
    if (kind === 'move') {
      const meta = getMoveMetadata(key)?.meta ?? null
      return meta ? { id: dexSelectionId(kind, key), kind, key, name: key, meta, score: 0 } : null
    }
    if (kind === 'ability') {
      const ability = ABILITY_INDEX.byKey.get(key)
      return ability ? { id: dexSelectionId(kind, key), kind, key, koLabel: ability.koLabel, pokemonKeys: ability.pokemonKeys, score: 0 } : null
    }
    const canonicalItem = canonicalChampionsItemName(key)
    return CHAMPIONS_ITEM_OPTIONS.includes(canonicalItem as ChampionsItem) || resolveItemInfo(key)
      ? { id: dexSelectionId(kind, key), kind, key, item: key, previewText: '', score: 0 }
      : null
}

export function buildDexBrowseResults(
  hasDexUnifiedSearch: boolean, dexCategoryResults: DexResultItem[], dexSearchMode: DexSearchMode,
  dexSpeciesOptions: ReturnType<typeof filterSpeciesOptions>, dexMoveOptions: ReturnType<typeof filterDexMoveOptions>,
  dexAbilityOptions: ReturnType<typeof filterDexAbilityOptions>, dexItemOptions: string[], siteLanguage: SiteLanguage,
): DexResultItem[] {
    if (hasDexUnifiedSearch) return dexCategoryResults
    if (dexSearchMode === 'pokemon') return dexSpeciesOptions.flatMap((option, score) => {
      const row = indexByKey.get(option.key)
      return row ? [{ id: dexSelectionId('pokemon', option.key), kind: 'pokemon' as const, key: option.key, row, score }] : []
    })
    if (dexSearchMode === 'move') return dexMoveOptions.map((option, score) => ({ id: dexSelectionId('move', option.key), kind: 'move' as const, key: option.key, name: option.name, meta: option.meta, score }))
    if (dexSearchMode === 'ability') return dexAbilityOptions.map((option, score) => ({ id: dexSelectionId('ability', option.key), kind: 'ability' as const, key: option.key, koLabel: option.koLabel, pokemonKeys: option.pokemonKeys, score }))
    return dexItemOptions.map((item, score) => ({ id: dexSelectionId('item', item), kind: 'item' as const, key: item, item, previewText: localizedDexText(itemDescriptionFor(item), siteLanguage)?.summary ?? '', score }))
}
