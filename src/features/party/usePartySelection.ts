import React from 'react'
import { sanitizeSelectedIndex } from '../../shared/input/selectedIndex'

export function usePartySelection(initialValue: unknown, initialLength: number, partyLength: number) {
  const [selectedMy, setSelectedMy] = React.useState(() => sanitizeSelectedIndex(initialValue, initialLength))
  const safeSelectedMy = sanitizeSelectedIndex(selectedMy, partyLength)
  if (safeSelectedMy !== selectedMy) setSelectedMy(safeSelectedMy)
  return [selectedMy, setSelectedMy] as const
}
