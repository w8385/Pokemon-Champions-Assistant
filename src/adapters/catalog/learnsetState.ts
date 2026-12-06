import type { FormLearnset, LEARNSET_SOURCE } from '../../domain/champions/sharedLearnsets'
import type { MoveOption } from '../../domain/champions/moveModel'

export type MovePoolState = { status: 'idle' | 'loading' | 'ready' | 'error' | FormLearnset['status']; moves: MoveOption[] }

export type SharedPoolState = FormLearnset | { status: 'loading' | 'load-error'; moves: MoveOption[]; moveIds: number[]; provenance: typeof LEARNSET_SOURCE }
