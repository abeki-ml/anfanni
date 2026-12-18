// A tiny helper that loads data for a page and tells it which of 3 things to show:
// "loading", "error" (with a message and a retry), or "ready" (with the data).
//
// Usage:   const page = useLoad(() => getTrack(slug), [slug])
//          if (page.status === 'loading') ...

import { useEffect, useState } from 'react'

export type Loaded<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string; status_code: number | null; retry: () => void }
  | { status: 'ready'; data: T; reload: () => void; setData: (data: T) => void }

type Settled<T> = { key: string; data?: T; message?: string; code?: number | null }

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): Loaded<T> {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const key = `${JSON.stringify(deps)}#${attempt}`

  useEffect(() => {
    let cancelled = false
    load()
      .then((data) => {
        if (!cancelled) setSettled({ key, data })
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Something went wrong.'
        const code = typeof (error as { status?: unknown })?.status === 'number' ? (error as { status: number }).status : null
        if (!cancelled) setSettled({ key, message, code })
      })
    return () => {
      cancelled = true
    }
    // `load` is a new function on every render; the key (our real inputs) decides when to reload.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Anything that was loaded for a different key (another lesson, or before "Try again") counts as loading.
  if (!settled || settled.key !== key) return { status: 'loading' }
  if (settled.message !== undefined) {
    return { status: 'error', message: settled.message, status_code: settled.code ?? null, retry: () => setAttempt((n) => n + 1) }
  }
  return {
    status: 'ready',
    data: settled.data as T,
    reload: () => setAttempt((n) => n + 1),
    setData: (data: T) => setSettled({ key, data }),
  }
}
