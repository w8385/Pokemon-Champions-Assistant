import type { MoveOption } from './moveModel'
import { getDexGameMoveIdentity } from './dexGameMoveIndex'

/** One dated, exact-form authority for both battle choices and Dex relationships. */
export const LEARNSET_SOURCE = {
  kind: 'game-snapshot' as const,
  date: '2026-09-09' as const,
  commit: '50e7233b78c3b81df29563f9695386c28e77fc95' as const,
}
export type LearnsetProvenance = typeof LEARNSET_SOURCE & {
  reason?: 'ambiguous-form' | 'not-recorded'
  message?: string
}
export type FormLearnset = {
  status: 'ready-verified' | 'legacy-unverified' | 'missing' | 'load-error'
  primaryId?: string
  moveIds: number[]
  moves: MoveOption[]
  provenance: LearnsetProvenance
}
export type MoveLearners = { status: 'ready-verified' | 'missing' | 'load-error'; keys: string[]; provenance: LearnsetProvenance }

// The 2 MB source remains behind a dynamic-import boundary, never in startup chunks.
async function snapshot() { return (await import('../../canonical-data/champions/dexGameLearnsets.json')).default }

type SnapshotFields = {
  readonly primaryId?: string
  readonly moveIds: readonly number[]
  readonly moves: readonly Readonly<MoveOption>[]
  readonly error?: unknown
}
export type FormLearnsetSnapshot = SnapshotFields & (
  { readonly status: 'idle'; readonly provenance?: undefined } |
  { readonly status: 'loading' | 'load-error' | 'ready-verified' | 'missing'; readonly provenance: Readonly<LearnsetProvenance> }
)

type FormEntry = { snapshot: FormLearnsetSnapshot; task: Promise<FormLearnsetSnapshot> }
const idle: FormLearnsetSnapshot = Object.freeze({ status: 'idle', moves: Object.freeze([]), moveIds: Object.freeze([]) })
const entries = new Map<string, FormEntry>()
const listeners = new Set<() => void>()

export function getFormLearnsetSnapshot(key: string): FormLearnsetSnapshot { return entries.get(key)?.snapshot ?? idle }
export function getFormLearnsetServerSnapshot(): FormLearnsetSnapshot { return idle }
export function subscribeFormLearnsets(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function publish() {
  for (const listener of [...listeners]) {
    if (!listeners.has(listener)) continue
    try { listener() } catch (error) { console.error('Form learnset listener failed', error) }
  }
}

export function requestFormLearnset(key: string): Promise<FormLearnsetSnapshot> {
  const existing = entries.get(key)
  if (existing) return existing.task
  const entry: FormEntry = {
    snapshot: Object.freeze({ status: 'loading', moves: idle.moves, moveIds: idle.moveIds, provenance: LEARNSET_SOURCE }),
    task: Promise.resolve().then(async () => {
      const data = await snapshot()
      const form = Object.prototype.hasOwnProperty.call(data.forms, key) ? data.forms[key as keyof typeof data.forms] : undefined
      if (form) return Object.freeze({
        status: 'ready-verified' as const, primaryId: form.primaryId,
        moveIds: Object.freeze([...form.moves]),
        moves: Object.freeze(form.moves.map(id => Object.freeze({ name: data.moves[String(id) as keyof typeof data.moves].appName, type: data.moves[String(id) as keyof typeof data.moves].type }))),
        provenance: Object.freeze({ ...LEARNSET_SOURCE }),
      })
      const ambiguous = Object.prototype.hasOwnProperty.call(data.unresolved, key)
      return Object.freeze({ status: 'missing' as const, moves: idle.moves, moveIds: idle.moveIds, provenance: Object.freeze({
        ...LEARNSET_SOURCE, reason: ambiguous ? 'ambiguous-form' as const : 'not-recorded' as const,
        message: ambiguous ? '성별·품종이 확정되지 않아 습득 기술을 표시하지 않습니다.' : '고정 스냅샷에 검증된 폼이 아닙니다.',
      }) })
    }).then(result => {
      entry.snapshot = result
      publish()
      return result
    }, error => {
      const failure: unknown = error
      entry.snapshot = Object.freeze({ status: 'load-error', moves: idle.moves, moveIds: idle.moveIds, error: failure, provenance: Object.freeze({ ...LEARNSET_SOURCE }) })
      publish()
      throw error
    }),
  }
  entries.set(key, entry)
  publish()
  return entry.task
}

export async function loadFormLearnset(key: string): Promise<FormLearnset> {
  const result = await requestFormLearnset(key)
  if (result.status !== 'ready-verified' && result.status !== 'missing') throw result.error instanceof Error ? result.error : new Error('Form learnset unavailable')
  return {
    status: result.status, ...(result.status === 'ready-verified' ? { primaryId: result.primaryId } : {}),
    moveIds: [...result.moveIds], moves: result.moves.map(move => ({ ...move })),
    provenance: { ...result.provenance },
  }
}

export async function loadMoveLearners(name: string): Promise<MoveLearners> {
  const move = getDexGameMoveIdentity(name)
  if (!move) return { status: 'missing', keys: [], provenance: { ...LEARNSET_SOURCE, reason: 'not-recorded' } }
  const data = await snapshot()
  return { status: 'ready-verified', keys: Object.entries(data.forms).filter(([, form]) => form.moves.includes(move.id)).map(([key]) => key), provenance: LEARNSET_SOURCE }
}

/** Eligibility is only a ready pool; saved/raw moves are never mutated by this projection. */
export function choicesForPool(pool: { status: FormLearnset['status'] | 'loading'; moves: MoveOption[] } | undefined): MoveOption[] {
  return pool?.status === 'ready-verified' || pool?.status === 'legacy-unverified' ? pool.moves : []
}

export function moveInPool(name: string, moves: MoveOption[]): boolean {
  const recorded = getDexGameMoveIdentity(name)
  return moves.some(move => {
    const candidate = getDexGameMoveIdentity(move.name)
    return recorded && candidate ? recorded.id === candidate.id : move.name === name
  })
}

/** Only ready exact-form evidence authorizes a new choice; recommendations are not evidence. */
export function resolveEligibleMoveInput(raw: string, pool: { status: FormLearnset['status'] | 'loading'; moves: MoveOption[] } | undefined): string | null {
  if (pool?.status !== 'ready-verified') return null
  const identity = getDexGameMoveIdentity(raw.trim())
  return identity ? pool.moves.find(move => getDexGameMoveIdentity(move.name)?.id === identity.id)?.name ?? null : null
}

/** Project recommendation data through the same exact-form gate used when it is selected. */
export function eligibleMoveRecommendations(names: readonly string[], pool: { status: FormLearnset['status'] | 'loading'; moves: MoveOption[] } | undefined): string[] {
  const seen = new Set<string>()
  return names.flatMap(raw => {
    const accepted = resolveEligibleMoveInput(raw, pool)
    if (!accepted || seen.has(accepted)) return []
    seen.add(accepted)
    return [accepted]
  })
}

/** Preserve unchanged raw history and permit explicit clearing without source evidence. */
export function commitRecordedMoveInput(raw: string, previous: string, pool: { status: FormLearnset['status'] | 'loading'; moves: MoveOption[] } | undefined): string {
  if (raw === previous) return previous
  if (!raw.trim()) return ''
  return resolveEligibleMoveInput(raw, pool) ?? previous
}

/** A recorded move absent from this pinned snapshot is not declared illegal. */
export function recordedMoveSnapshotState(name: string, pool: { status: FormLearnset['status'] | 'loading'; moves: MoveOption[] } | undefined): 'pending' | 'in-snapshot' | 'outside-snapshot' | 'unverified' {
  if (!pool || pool.status === 'loading') return 'pending'
  if (pool.status !== 'ready-verified') return 'unverified'
  return moveInPool(name, pool.moves) ? 'in-snapshot' : 'outside-snapshot'
}
