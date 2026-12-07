import React from 'react'
import type { DoubleBoardSlot, PersistedState } from '../../app/types'
import type { PartyMember, OpponentState } from '../../domain/party/partyDraftModel'
import { DOUBLE_SPREAD_MOVE_NAMES } from '../../domain/battle/moveTags'
import { normalizeSearchText } from '../../domain/battle/moveKey'

type DoubleSlotMeta = {
  myLeft: { side: 'my'; option: { member: PartyMember } | null }
  myRight: { side: 'my'; option: { member: PartyMember } | null }
  oppLeft: { side: 'opp'; option: { entry: OpponentState } | null }
  oppRight: { side: 'opp'; option: { entry: OpponentState } | null }
}

type LegacySelectionInput = {
  persisted: PersistedState | null | undefined
  doubleSlotMeta: DoubleSlotMeta
  confirmedMovesByKey: Readonly<Record<string, string[]>>
  doubleActionFocusSlot: DoubleBoardSlot
  doubleFocusedActionTarget: DoubleBoardSlot
  doubleFocusedActionMove: string
}

export function useDoubleLegacySelection({ persisted, doubleSlotMeta, confirmedMovesByKey, doubleActionFocusSlot, doubleFocusedActionTarget, doubleFocusedActionMove }: LegacySelectionInput) {
  const [doubleAttackerSlot, setDoubleAttackerSlot] = React.useState<DoubleBoardSlot>(() => persisted?.doubleAttackerSlot === 'myLeft' || persisted?.doubleAttackerSlot === 'myRight' || persisted?.doubleAttackerSlot === 'oppLeft' || persisted?.doubleAttackerSlot === 'oppRight' ? persisted.doubleAttackerSlot : 'myLeft')
  const [doubleDefenderSlot, setDoubleDefenderSlot] = React.useState<DoubleBoardSlot>(() => persisted?.doubleDefenderSlot === 'myLeft' || persisted?.doubleDefenderSlot === 'myRight' || persisted?.doubleDefenderSlot === 'oppLeft' || persisted?.doubleDefenderSlot === 'oppRight' ? persisted.doubleDefenderSlot : 'oppLeft')
  const [doubleSpreadMove, setDoubleSpreadMove] = React.useState(() => Boolean(persisted?.doubleSpreadMove))
  const [doubleMoveName, setDoubleMoveName] = React.useState(() => typeof persisted?.doubleMoveName === 'string' ? persisted.doubleMoveName : '')
  const doubleDamageAttackerMeta = doubleSlotMeta[doubleAttackerSlot]
  const doubleAttackerMoves = React.useMemo(() => {
    if (!doubleDamageAttackerMeta.option) return [] as string[]
    return (doubleDamageAttackerMeta.side === 'my'
      ? (confirmedMovesByKey[doubleDamageAttackerMeta.option.member.key] ?? [])
      : doubleDamageAttackerMeta.option.entry.revealedMoves
    ).filter(Boolean)
  }, [confirmedMovesByKey, doubleDamageAttackerMeta])

  React.useEffect(() => {
    if (doubleAttackerSlot !== doubleActionFocusSlot) setDoubleAttackerSlot(doubleActionFocusSlot)
    if (doubleDefenderSlot !== doubleFocusedActionTarget) setDoubleDefenderSlot(doubleFocusedActionTarget)
    if (doubleMoveName !== doubleFocusedActionMove) setDoubleMoveName(doubleFocusedActionMove)
  }, [doubleActionFocusSlot, doubleAttackerSlot, doubleDefenderSlot, doubleFocusedActionMove, doubleFocusedActionTarget, doubleMoveName])
  React.useEffect(() => {
    if (!doubleAttackerMoves.length) {
      if (doubleMoveName) setDoubleMoveName('')
      return
    }
    if (!doubleAttackerMoves.includes(doubleMoveName)) setDoubleMoveName(doubleAttackerMoves[0])
  }, [doubleAttackerMoves, doubleMoveName])

  React.useEffect(() => {
    if (!doubleMoveName) return
    setDoubleSpreadMove(DOUBLE_SPREAD_MOVE_NAMES.has(normalizeSearchText(doubleMoveName)))
  }, [doubleMoveName])

  return { doubleAttackerSlot, doubleDefenderSlot, doubleSpreadMove, doubleMoveName }
}
