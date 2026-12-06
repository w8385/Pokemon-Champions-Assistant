import type { PersistedState } from '../../app/types'

export const STORAGE_KEY = 'pokemon-champions-assistant-demo:v1'

export function loadPersistedState(): { value: PersistedState | null; error: boolean } {
  if (typeof window === 'undefined') return { value: null, error: false }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { value: null, error: false }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid persisted state')
    return { value: parsed, error: false }
  } catch {
    return { value: null, error: true }
  }
}

export function persistWorkspace(storage: Pick<Storage, 'setItem'> | (() => Pick<Storage, 'setItem'>), key: string, payload: object): boolean {
  try { (typeof storage === 'function' ? storage() : storage).setItem(key,JSON.stringify(payload)); return true } catch { return false }
}

export type PersistenceStatus = 'saving' | 'saved' | 'failed' | 'read-failed'

export function createPersistenceController(storage: () => Pick<Storage, 'setItem'>, key: string, readFailed: boolean) {
  let status: PersistenceStatus = readFailed ? 'read-failed' : 'saving'
  const listeners = new Set<() => void>()
  const publish = (next: PersistenceStatus) => {
    if (Object.is(status, next)) return
    status = next

    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue
      try {
        listener()
      } catch (error) {
        console.error('Persistence status listener failed', error)
      }
    }
  }
  return {
    getSnapshot: () => status,
    // keep: SSR and initial hydration must share a window-free status.
    getServerSnapshot: (): PersistenceStatus => 'saving',
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    markPendingWrite: () => publish('saving'),
    persist: (payload: object) => {
      const saved = persistWorkspace(storage, key, payload)
      publish(saved ? 'saved' : 'failed')
      return saved
    },
  }
}
