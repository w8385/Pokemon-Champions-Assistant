import React from 'react'

type RouteQuery = { dexSearch?: string; dexUnifiedSearch?: string }

export function useDexSearchQuery(initial: RouteQuery | null | undefined) {
  const [dexSearch, setDexSearch] = React.useState(() => initial?.dexSearch ?? '')
  const [dexUnifiedSearch, setDexUnifiedSearch] = React.useState(() => initial?.dexUnifiedSearch ?? initial?.dexSearch ?? '')
  const [dexUnifiedSearchDraft, setDexUnifiedSearchDraft] = React.useState(() => initial?.dexUnifiedSearch ?? initial?.dexSearch ?? '')
  const [dexUnifiedSearchComposing, setDexUnifiedSearchComposing] = React.useState(false)

  if (!dexUnifiedSearchComposing && dexSearch !== dexUnifiedSearch) setDexSearch(dexUnifiedSearch)

  React.useEffect(() => {
    if (dexUnifiedSearchComposing) return
    const timeout = window.setTimeout(() => {
      setDexUnifiedSearch(previous => previous === dexUnifiedSearchDraft ? previous : dexUnifiedSearchDraft)
    }, 120)
    return () => window.clearTimeout(timeout)
  }, [dexUnifiedSearchComposing, dexUnifiedSearchDraft])

  const deferredDexSearch = React.useDeferredValue(dexSearch)
  const deferredDexUnifiedSearch = React.useDeferredValue(dexUnifiedSearch)
  const dexQueryPending = dexUnifiedSearchComposing || dexUnifiedSearchDraft !== deferredDexUnifiedSearch || dexUnifiedSearchDraft !== deferredDexSearch

  const editDraft = React.useCallback((value: string) => setDexUnifiedSearchDraft(value), [])
  const compositionStart = React.useCallback(() => setDexUnifiedSearchComposing(true), [])
  const compositionEnd = React.useCallback((value: string) => {
    setDexUnifiedSearchComposing(false)
    setDexUnifiedSearchDraft(value)
    setDexUnifiedSearch(value)
  }, [])
  const restoreRouteQuery = React.useCallback((route: RouteQuery) => {
    setDexSearch(route.dexSearch ?? route.dexUnifiedSearch ?? '')
    setDexUnifiedSearch(route.dexUnifiedSearch ?? route.dexSearch ?? '')
    setDexUnifiedSearchDraft(route.dexUnifiedSearch ?? route.dexSearch ?? '')
  }, [])
  const openDetailQuery = React.useCallback((value: string) => {
    setDexUnifiedSearchDraft(value)
    setDexUnifiedSearch(value)
    setDexSearch(value)
  }, [])

  return { dexUnifiedSearch, dexUnifiedSearchDraft, dexUnifiedSearchComposing,
    deferredDexSearch, deferredDexUnifiedSearch, dexQueryPending,
    editDraft, compositionStart, compositionEnd, restoreRouteQuery, openDetailQuery }
}
