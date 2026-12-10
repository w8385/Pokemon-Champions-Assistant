import { normalizeSearchText } from '../../domain/battle/moveKey.ts'
export { normalizeSearchText } from '../../domain/battle/moveKey.ts'
import { getJaName } from '../display/jaLabels.ts'
import type { SpeedLineSpecies } from '../../domain/battle/speed/speedLineModel.ts'
import { normalizeMatchText, rankedSearch } from './searchMatching.ts'
import { byDisplayName } from './displayOrder.ts'



export function speciesSearchCandidates(row: SpeedLineSpecies): string[] {
  const base = [row.name_ko, row.name_en, row.name_ja, getJaName(row.key, row.name_ko, row.name_en), row.key].filter(Boolean) as string[]
  const extra: string[] = []
  if (row.name_ko.startsWith('메가')) extra.push(row.name_ko.replace(/^메가/, ''))
  if (row.name_en.toLowerCase().startsWith('mega ')) extra.push(row.name_en.replace(/^Mega\s+/i, ''))
  if (row.key.startsWith('mega-')) extra.push(row.key.slice(5))
  if (row.key.startsWith('rotom-')) extra.push(`로토무${row.name_ko.replace(/로토무$/, '')}`)
  if (row.key.startsWith('gourgeist-')) extra.push(row.name_ko.replace(/^보통\s*/, ''), row.name_en.replace(/^Gourgeist\s*/, 'Gourgeist '))
  const koreanFormName = row.name_ko.match(/^(.+?)\s*\(([^()]+)\)$/)
  if (koreanFormName) extra.push(`${koreanFormName[2]} ${koreanFormName[1]}`)
  if (row.key === 'basculegion') extra.push('대쓰여너', '대쓰여너수컷', 'Basculegion', 'Basculegion Male')
  if (row.key === 'basculegion-female') extra.push('대쓰여너', '대쓰여너암컷', 'Basculegion', 'Basculegion Female')
  if (row.key === 'floette-eternal-flower') extra.push('영원의 꽃 플라엣테', '영원의꽃 플라엣테', '영원의꽃플라엣테', 'Eternal Flower Floette')
  return Array.from(new Set([...base, ...extra].flatMap(entry => [entry, normalizeSearchText(entry)])))
}

export function searchPokemon<T extends SpeedLineSpecies>(rows: readonly T[], query: string, options?: { includeMega?: boolean; allowLoose?: boolean; limit?: number }): T[] {
  const candidates = options?.includeMega === false ? rows.filter(row => !row.key.startsWith('mega-')) : rows
  const sorted = byDisplayName(candidates, row => row.name_ko, row => row.key)
  return rankedSearch(sorted, query, row => {
    const official = [row.name_ko, row.name_en, row.name_ja, row.key]
    const aliases = speciesSearchCandidates(row).filter(name => !official.some(entry => entry && normalizeMatchText(entry) === normalizeMatchText(name)))
    return { official, aliases }
  }, options)
}


export function prioritizeExactSpecies<T extends SpeedLineSpecies>(matched: readonly T[], query: string): T[] {
  const normalized = normalizeSearchText(query.trim())
  if (!normalized) return [...matched]
  return [...matched].sort((a, b) => {
    const exact = (row: T) => [row.name_ko, row.name_en, row.name_ja, row.key].some(name => name && normalizeSearchText(name) === normalized)
    return Number(exact(b)) - Number(exact(a))
  })
}
