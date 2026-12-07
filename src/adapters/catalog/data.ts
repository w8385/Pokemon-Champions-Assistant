import type { DexDescriptionBundle } from '../../app/types'
import type { MoveMeta } from '../../domain/champions/moveModel'
import { CHAMPIONS_ITEM_OPTIONS } from '../../domain/champions/championsItems'
import { championsData, additionalFormSpecs } from '../../domain/champions/effectiveRoster'
import { requiredMegaStone } from '../../domain/champions/itemIdentity'
import { connectLegacyMoveMetadata } from '../../domain/champions/moveMetadata'

// Install the lookup on adapter evaluation, before any consumer can observe
// the async catalog. The same object is populated in place at readiness.
connectLegacyMoveMetadata(name => MOVE_META_BY_NAME[name] ?? null)

type UsageTopMovesRecord = Record<string, { moves?: string[], sourceFormat?: string, sourcePokemon?: string, fallback?: boolean }>
let usageTopMovesByKeyCache: UsageTopMovesRecord | null = null
const usageTopMovesListeners = new Set<() => void>()

export function getUsageTopMovesSnapshot(): Readonly<UsageTopMovesRecord> | null {
  return usageTopMovesByKeyCache
}

export function subscribeUsageTopMoves(listener: () => void): () => void {
  usageTopMovesListeners.add(listener)
  return () => { usageTopMovesListeners.delete(listener) }
}

export async function loadUsageTopMovesByKey() {
  if (usageTopMovesByKeyCache) return usageTopMovesByKeyCache
  const mod = await import('../../canonical-data/champions/championsUsageTopMoves.json')
  if (!usageTopMovesByKeyCache) {
    usageTopMovesByKeyCache = mod.default
    for (const listener of [...usageTopMovesListeners]) {
      if (!usageTopMovesListeners.has(listener)) continue
      try {
        listener()
      } catch (error) {
        console.error('Usage top moves listener failed', error)
      }
    }
  }
  return usageTopMovesByKeyCache
}

export function usageTopMovesFromSnapshot(snapshot: Readonly<UsageTopMovesRecord> | null, key: string, limit = 10) {
  return (snapshot?.[key]?.moves ?? []).slice(0, limit)
}

export function usageTopMovesForKey(key: string, limit = 10) {
  return usageTopMovesFromSnapshot(usageTopMovesByKeyCache, key, limit)
}

export const MOVE_META_BY_NAME: Record<string, MoveMeta> = {}

export async function loadMoveMetaByName() {
  if (Object.keys(MOVE_META_BY_NAME).length) return MOVE_META_BY_NAME
  const mod = await import('../../canonical-data/champions/championsLearnedMoveMeta.json')
  Object.assign(MOVE_META_BY_NAME, mod.default as Record<string, MoveMeta>)
  return MOVE_META_BY_NAME
}

let dexDescriptionsCache: DexDescriptionBundle | null = null
const dexDescriptionListeners = new Set<() => void>()

export function getDexDescriptionsReady(): boolean {
  return dexDescriptionsCache !== null
}

export function subscribeDexDescriptions(listener: () => void): () => void {
  dexDescriptionListeners.add(listener)
  return () => { dexDescriptionListeners.delete(listener) }
}

export async function loadDexDescriptions() {
  if (dexDescriptionsCache) return dexDescriptionsCache
  const mod = await import('../../canonical-data/dex/dexDescriptions.json')
  if (!dexDescriptionsCache) {
    dexDescriptionsCache = mod.default

    for (const listener of [...dexDescriptionListeners]) {
      if (!dexDescriptionListeners.has(listener)) continue
      try {
        listener()
      } catch (error) {
        console.error('Dex description readiness listener failed', error)
      }
    }
  }
  return dexDescriptionsCache
}

export function getDexDescriptionsSync() {
  return dexDescriptionsCache
}

let spriteHashIndexCache: { key: string; hash: string }[] | null = null

export async function loadSpriteHashIndex() {
  if (spriteHashIndexCache) return spriteHashIndexCache
  const mod = await import('../../assets/championSpriteHashes.json')
  spriteHashIndexCache = (mod.default as { key: string; hash: string }[])
    .filter((entry) => typeof entry?.key === 'string' && typeof entry?.hash === 'string')
  return spriteHashIndexCache
}


function normalizeSearchText(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^0-9a-z가-힣ぁ-んァ-ヶ一-龯]+/g, '')
}

let itemIndexCache: { byKey: Map<string, DexDescriptionBundle['items'][string]>; byNormalized: Map<string, { key: string; entry: DexDescriptionBundle['items'][string] }> } | null = null
export type DexCatalogSearchInputs = {
  moveMetaByName: Readonly<Record<string, MoveMeta>>
  descriptions: DexDescriptionBundle | null
  itemIndex: ReturnType<typeof getItemIndexSync>
}

export function getDexCatalogSearchInputs(): DexCatalogSearchInputs {
  return {
    moveMetaByName: { ...MOVE_META_BY_NAME },
    descriptions: getDexDescriptionsSync(),
    itemIndex: getItemIndexSync(),
  }
}
const offeredItemKeys = new Set<string>([
  ...CHAMPIONS_ITEM_OPTIONS,
  ...[...championsData.rows, ...additionalFormSpecs].map(row => requiredMegaStone(row.key)).filter((stone): stone is string => Boolean(stone)),
])

export function getItemIndexSync() {
  if (itemIndexCache) return itemIndexCache
  const bundle = getDexDescriptionsSync()
  if (!bundle) return null
  const byKey = new Map<string, DexDescriptionBundle['items'][string]>()
  const byNormalized = new Map<string, { key: string; entry: DexDescriptionBundle['items'][string] }>()
  const ambiguous = new Set<string>()
  for (const [key, entry] of Object.entries(bundle.items)) {
    if (!offeredItemKeys.has(key)) continue
    byKey.set(key, entry)
    for (const candidate of [key, entry.nameKo, entry.nameEn, entry.nameJa]) {
      const token = normalizeSearchText(candidate)
      if (!token || ambiguous.has(token)) continue
      const previous = byNormalized.get(token)
      if (previous && previous.key !== key) {
        byNormalized.delete(token)
        ambiguous.add(token)
      } else byNormalized.set(token, { key, entry })
    }
  }
  itemIndexCache = { byKey, byNormalized }
  return itemIndexCache
}

export function moveDescriptionFor(name: string, inputs?: DexCatalogSearchInputs) {
  const bundle = inputs ? inputs.descriptions : getDexDescriptionsSync()
  return bundle?.moves[name] ?? null
}

export function abilityDescriptionFor(abilityKey: string, inputs?: DexCatalogSearchInputs) {
  const bundle = inputs ? inputs.descriptions : getDexDescriptionsSync()
  return bundle?.abilities[abilityKey] ?? null
}

export function resolveItemInfo(rawItem: string, inputs?: DexCatalogSearchInputs) {
  if (!rawItem) return null
  const itemIndex = inputs ? inputs.itemIndex : getItemIndexSync()
  if (!itemIndex) return null
  return itemIndex.byKey.has(rawItem)
    ? { key: rawItem, entry: itemIndex.byKey.get(rawItem)! }
    : itemIndex.byNormalized.get(normalizeSearchText(rawItem)) ?? null
}

export function itemDescriptionFor(rawItem: string, inputs?: DexCatalogSearchInputs) {
  return resolveItemInfo(rawItem, inputs)?.entry ?? null
}
