export type Row = {
  id: number
  key: string
  name_ko: string
  name_en: string
  name_ja?: string
  weightKg?: number
  hp: number
  attack: number
  defense: number
  spAttack: number
  spDefense: number
  speed: number
  fast: number
  neutral: number
  uninvested?: number
  scarf_fast: number
  scarf_neutral: number
  types: string[]
  types_ko: string[]
  abilities: string[]
  abilities_ko: string[]
  sprite?: string
}
