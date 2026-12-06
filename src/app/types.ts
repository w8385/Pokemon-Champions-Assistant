import type { Row } from '../domain/champions/rosterModel'
import type { PartyMember, OpponentState, SavedPartyPreset } from '../domain/party/partyDraftModel'
import type { DamageWeather, DamageTerrain, RivalryMode } from '../domain/battle/battleConditions'
import type { SiteLanguage } from '../shared/localization/siteLanguage'
import type { ConditionalPowerValue } from '../domain/battle/movePower'
import type { MoveMeta } from '../domain/champions/moveModel'
import type { EffortValues } from '../domain/champions/effortModel'
import type { LinkDraft } from '../domain/samples/creatorSampleLibrary'
import type { SpeedLineState } from '../features/speedline/speedLineState'


export type SampleSpeedTarget = OpponentState
export type SampleDamageTarget = OpponentState & {
  hpEv: number
  defenseEv: number
  spDefenseEv: number
  defenseNature: number
  spDefenseNature: number
  moveName: string
  opponentMoves: string[]
  opponentMoveName: string
  attackEv: number
  spAttackEv: number
  attackNature: number
  spAttackNature: number
  reverseAttackStage: number
  reverseDefenseStage: number
  reverseBurned: boolean
  reverseReflect: boolean
  reverseLightScreen: boolean
  reverseAuroraVeil: boolean
  reverseDefenderFullHp: boolean
  sampleConditions?: import('../domain/battle/sampleDamageProjection').SampleConditions
}

export type SavedSample = {
  id: string
  label: string
  member: PartyMember
  lockedMoves: string[]
}
export type OpponentBulkPreset = 'neutral-0' | 'hp-32' | 'phys-32' | 'spdef-32' | 'custom'
export type OpponentOffensePreset = 'neutral-0' | 'atk-32' | 'spa-32' | 'atk-32-plus' | 'spa-32-plus' | 'custom'
export type DoubleBoardSlot = 'myLeft' | 'myRight' | 'oppLeft' | 'oppRight'
export type MoveFilter = 'all' | 'core' | 'options' | 'utility'
export type MainSection = 'home' | 'single' | 'party' | 'double' | 'sample' | 'dex' | 'speedLine' | 'quickDamage'
export type SampleWorkbenchTab = 'builder' | 'speed' | 'damage' | 'library'
export type MainTab = 'party' | 'pick' | 'speed' | 'power'
export type AutocompleteHighlight = { id: string; index: number } | null

export type HoverTooltipCard = {
  kind: 'move' | 'ability' | 'item' | 'index'
  title: string
  subtitle?: string
  accentType?: string | null
  rows: { label: string; value: string }[]
  description?: string
  chips?: string[]
}

export type DexDescriptionBundle = {
  moves: Record<string, { moveId: number; nameEn: string; nameJa: string; text: Record<SiteLanguage, { summary: string; detail: string }>; effectChance?: number | null }>
  abilities: Record<string, { abilityId: number; nameKo: string; nameEn: string; nameJa: string; text: Record<SiteLanguage, { summary: string; detail: string }> }>
  items: Record<string, { itemId?: number; sourceItemId?: number; sourceLabels?: { name: string; description: string }; sourceCommit?: string; nameKo: string; nameEn: string; nameJa: string; text: Record<SiteLanguage, { summary: string; detail: string }> }>
}

export type PersistedState = {
  party?: PartyMember[]
  opponents?: OpponentState[]
  selectedMy?: number
  selectedOpp?: number
  calcSwapSides?: boolean
  calcAttackStage?: number
  calcDefenseStage?: number
  calcHitCount?: number
  calcWeather?: DamageWeather
  calcTerrain?: DamageTerrain
  calcBurned?: boolean
  calcCritical?: boolean
  calcAttackerLowHp?: boolean
  calcTargetPoisoned?: boolean
  calcDefenderFullHp?: boolean
  calcDefenderDisguise?: boolean
  calcMovedAfterTarget?: boolean
  calcFaintedAllies?: number
  calcRivalryMode?: RivalryMode
  calcParentalBond?: boolean
  calcDefenderStatused?: boolean
  calcElectromorphosisCharged?: boolean
  calcReflect?: boolean
  calcLightScreen?: boolean
  calcAuroraVeil?: boolean
  calcFriendGuard?: boolean
  calcTypeChangeStab?: boolean
  calcConditionalPowerValues?: Record<string, ConditionalPowerValue>
  calcOpponentBulkPreset?: OpponentBulkPreset
  calcOpponentHpEv?: number
  calcOpponentDefenseEv?: number
  calcOpponentSpDefenseEv?: number
  calcOpponentOffensePreset?: OpponentOffensePreset
  calcOpponentAttackEv?: number
  calcOpponentSpAttackEv?: number
  calcOpponentAttackNature?: number
  calcOpponentSpAttackNature?: number
  calcOpponentDefenseNature?: number
  calcOpponentSpDefenseNature?: number
  battleNote?: string
  confirmedMovesByKey?: Record<string, string[]>
  mainSection?: MainSection
  activeTab?: MainTab
  sampleForge?: PartyMember
  sampleLockedMoves?: string[]
  savedSamples?: SavedSample[]
  savedPartyPresets?: SavedPartyPreset[]
  activePartyPresetId?: string | null
  sampleWorkbenchTab?: SampleWorkbenchTab
  creatorLinkDrafts?: LinkDraft[]
  sampleSpeedTargets?: SampleSpeedTarget[]
  sampleDamageTargets?: SampleDamageTarget[]
  doubleMyLeft?: number
  doubleMyRight?: number
  doubleOppLeft?: number
  doubleOppRight?: number
  doubleTrickRoom?: boolean
  doubleTailwindMy?: boolean
  doubleTailwindOpp?: boolean
  doubleFriendGuardMy?: boolean
  doubleFriendGuardOpp?: boolean
  doubleWideGuardMy?: boolean
  doubleWideGuardOpp?: boolean
  doubleAttackerSlot?: DoubleBoardSlot
  doubleDefenderSlot?: DoubleBoardSlot
  doubleSpreadMove?: boolean
  doubleMoveName?: string
  doubleProtectMyLeft?: boolean
  doubleProtectMyRight?: boolean
  doubleProtectOppLeft?: boolean
  doubleProtectOppRight?: boolean
  doubleActionMoveMyLeft?: string
  doubleActionMoveMyRight?: string
  doubleActionMoveOppLeft?: string
  doubleActionMoveOppRight?: string
  doubleActionTargetMyLeft?: DoubleBoardSlot
  doubleActionTargetMyRight?: DoubleBoardSlot
  doubleActionTargetOppLeft?: DoubleBoardSlot
  doubleActionTargetOppRight?: DoubleBoardSlot
  doubleActionFocusSlot?: DoubleBoardSlot
}

export type ImportExportPayload = PersistedState & {
  version: 1
}

export type OcrImportedPartyMember = {
  member: PartyMember
  lockedMoves: string[]
  rawLines: string[]
}

export type OcrStatKey = keyof EffortValues

export type CropRect = {
  x: number
  y: number
  width: number
  height: number
}

export type SearchFieldTarget = { side: 'party' | 'opponent'; idx: number } | { side: 'sample' | 'opponentQuick'; idx: 0 } | null
export type MoveFieldTarget = { key: string; slotIdx: number; scope: 'party' | 'sample' | 'opponent' } | null
export type ItemFieldTarget = { scope: 'party'; idx: number } | { scope: 'sample'; idx: 0 } | { scope: 'opponent'; idx: number } | null
export type MetaListField = { scope: 'party'; idx: number; field: 'ability' | 'nature' } | { scope: 'sample'; field: 'ability' | 'nature' } | null
export type ViewState = {
  speedLineWarnings?: string[]
  speedLineState?: SpeedLineState
  mainSection?: MainSection
  activeTab?: MainTab
  sampleWorkbenchTab?: SampleWorkbenchTab
  librarySourceId?: string | null
  libraryLanguage?: 'all' | 'ko' | 'ja'
  libraryFormat?: 'all' | 'singles' | 'doubles'
  libraryQuery?: string
  libraryContentKind?: 'party' | 'pokemon'
  dexSearchMode?: DexSearchMode
  dexSearch?: string
  dexUnifiedSearch?: string
  dexSelectedValue?: string
  selectedMy?: number
  selectedOpp?: number
}

export type DexSearchMode = 'pokemon' | 'move' | 'ability' | 'item'
export type DexResultItem =
  | { id: string; kind: 'pokemon'; key: string; row: Row; score: number }
  | { id: string; kind: 'move'; key: string; name: string; meta: MoveMeta; score: number }
  | { id: string; kind: 'ability'; key: string; koLabel: string; pokemonKeys: string[]; score: number }
  | { id: string; kind: 'item'; key: string; item: string; previewText: string; score: number }
