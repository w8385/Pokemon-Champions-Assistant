export type CalcMode = 'physical' | 'special'
export type MoveCategory = CalcMode | 'status'
export type MoveOption = { name: string; type: string | null }
export type MoveMeta = {
  type: string | null
  category: MoveCategory | null
  power: number | null
  accuracy?: number | null
  pp?: number | null
  hits?: number
  hitPowers?: number[]
  variablePower?: boolean
  usesDefenseAsAttack?: boolean
  targetsDefenseStat?: 'defense' | 'spDefense'
  alwaysCrit?: boolean
  priority?: number | null
}
