import type { NatureId } from '../champions/natures'
import type { EffortValues } from '../champions/effortModel'

export type MemberConfig = {
  nature: NatureId
  scarf: boolean
  speedStage: number
}

export type PartyTuning = {
  magicNumber: number
  maxValue: number
}

export type PartyMember = {
  key: string
  config: MemberConfig
  picked: boolean
  evs: EffortValues
  tuning: PartyTuning
  item: string
  ability: string
}

export type OpponentState = {
  key: string
  /** Absent means the whole nature/offensive investment is unknown. */
  /** Absent means the whole nature/offensive investment is unknown. */
  nature?: NatureId
  attackEv?: number
  spAttackEv?: number
  item: string
  ability: string
  notes: string
  revealedMoves: string[]
  natureBoost: boolean
  scarf: boolean
  speedStage: number
  picked: boolean
  hpEv: number
  defenseEv: number
  spDefenseEv: number
  speedEv: number
  defenseNature: number
  spDefenseNature: number
}

export type SavedPartyPreset = {
  id: string
  label: string
  party: PartyMember[]
  lockedMovesBySlot: string[][]
}
