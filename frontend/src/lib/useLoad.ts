// A tiny helper that loads data for a page and tells it which of 3 things to show:
// "loading", "error" (with a message and a retry), or "ready" (with the data).
//
// Usage:   const page = useLoad(() => getTrack(slug), [slug])
//          if (page.status === 'loading') ...
//
// Remembering what was already loaded ("stale while revalidate"):
//   const page = useLoad(() => getTrack(slug), [slug], { cache: 'track' })
// With a `cache` name, the answer is kept in memory. The next time ANY page asks the same question it shows the
// remembered answer at once (no spinner) and quietly asks the server again in the background, then swaps in the fresh
// answer. It is like a newspaper stand: you can read yesterday's paper immediately while today's is being delivered.
//   * Younger than FRESH_MS: the remembered answer is used and the server is not asked at all.
//   * Anything that changes data (a POST, PUT or PATCH that succeeded) forgets everything (see `forgetEverything`),
//     and so does logging in or out, so one person never sees another person's answers.

import { useEffect, useState } from 'react'

export type Loaded<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string; status_code: number | null; retry: () => void }
  | { status: 'ready'; data: T; reload: () => void; setData: (data: T) => void }

type Settled<T> = { key: string; data?: T; message?: string; code?: number | null }
type Remembered = { data: unknown; at: number }

// How long a remembered answer is trusted without asking the server again.
export const FRESH_MS = 15_000

const remembered = new Map<string, Remembered>()
const inFlight = new Map<string, Promise<unknown>>()

export const cacheKeyFor = (name: string, deps: unknown[]) => `${name}:${JSON.stringify(deps)}`

// Forget every remembered answer. Called after anything is saved, and when someone logs in or out.
export function forgetEverything(): void {
  remembered.clear()
  inFlight.clear()
}

export function remember<T>(key: string, data: T): void {
  remembered.set(key, { data, at: Date.now() })
}

// Asks the server (once, even if two pages ask at the same moment) and remembers the answer.
function fetchAndRemember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key)
  if (running) return running as Promise<T>
  const promise = load()
    .then((data) => {
      // If everything was forgotten while we waited (a save happened), this answer may already be out of date: do not keep it.
      if (inFlight.get(key) === promise) remember(key, data)
      return data
    })
    .finally(() => {
      if (inFlight.get(key) === promise) inFlight.delete(key)
    })
  inFlight.set(key, promise)
  return promise
}

// Warm the memory before the person asks (see lib/prefetch.ts). Never throws: a failed guess costs nothing.
export function prefetchLoad<T>(name: string, deps: unknown[], load: () => Promise<T>): void {
  const key = cacheKeyFor(name, deps)
  const known = remembered.get(key)
  if (known && Date.now() - known.at < FRESH_MS) return
  fetchAndRemember(key, load).catch(() => undefined)
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[], options?: { cache?: string; skip?: boolean }): Loaded<T> {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const key = `${JSON.stringify(deps)}#${attempt}`
  const cacheKey = options?.cache ? cacheKeyFor(options.cache, deps) : null
  const known = cacheKey ? (remembered.get(cacheKey) as Remembered | undefined) : undefined

  useEffect(() => {
    let cancelled = false
    if (options?.skip) return // nothing to ask (for example, a visitor who is not logged in)
    // A remembered answer that is still fresh needs no trip to the server (unless the person pressed "try again").
    // The page takes the remembered answer as its OWN (setSettled): if everything is forgotten a moment later (the learner pressed
    // "Start learning", which saves something), the page keeps showing it instead of going back to "Loading…" for ever.
    if (cacheKey && attempt === 0) {
      const fresh = remembered.get(cacheKey)
      if (fresh && Date.now() - fresh.at < FRESH_MS) {
        // oxlint-disable-next-line react-hooks/set-state-in-effect -- deliberate: the page keeps its own copy of what it shows
        setSettled({ key, data: fresh.data as T })
        return
      }
    }
    const request = cacheKey ? fetchAndRemember(cacheKey, load) : load()
    request
      .then((data) => {
        if (!cancelled) setSettled({ key, data })
      })
      .catch((error: unknown) => {
        // If we are already showing a remembered answer, keep it rather than replacing it with an error screen.
        if (cacheKey && remembered.has(cacheKey)) return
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

  if (options?.skip) return { status: 'loading' }
  const reload = () => setAttempt((n) => n + 1)
  const setData = (data: T) => {
    if (cacheKey) remember(cacheKey, data)
    setSettled({ key, data })
  }

  // Answered for exactly this question: show it.
  if (settled && settled.key === key) {
    if (settled.message !== undefined) {
      return { status: 'error', message: settled.message, status_code: settled.code ?? null, retry: () => setAttempt((n) => n + 1) }
    }
    return { status: 'ready', data: settled.data as T, reload, setData }
  }
  // Not answered yet, but we remember an answer from earlier: show that straight away while the new one is fetched.
  if (known) return { status: 'ready', data: known.data as T, reload, setData }
  // Anything that was loaded for a different key (another lesson, or before "Try again") counts as loading.
  return { status: 'loading' }
}
