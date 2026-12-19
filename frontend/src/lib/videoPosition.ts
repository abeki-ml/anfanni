// Remembers where a learner stopped in a course video, on the SERVER (so it follows them to another phone or computer).
// The player reports the current time often; we save it about every 15 seconds while it changes, and once more when the learner
// leaves the page (closing the tab, going to another page, or switching apps on a phone).

import { useCallback, useEffect, useRef } from 'react'
import { saveVideoPosition } from './api'

export const SAVE_EVERY_MS = 15_000
// A test shortens this to a few milliseconds instead of waiting 15 real seconds.
export const saving = { everyMs: SAVE_EVERY_MS }

export function usePositionSaver(videoId: string | null, enabled: boolean): (seconds: number) => void {
  const latest = useRef(0)
  const saved = useRef(0)

  useEffect(() => {
    if (!videoId || !enabled) return
    const flush = (leaving: boolean) => {
      if (latest.current > 0 && latest.current !== saved.current) {
        saved.current = latest.current
        void saveVideoPosition(videoId, latest.current, leaving)
      }
    }
    const timer = window.setInterval(() => flush(false), saving.everyMs)
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush(true)
    }
    const onLeave = () => flush(true)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onLeave)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onLeave)
      flush(true) // going to another page inside the app
    }
  }, [videoId, enabled])

  return useCallback((seconds: number) => {
    if (Number.isFinite(seconds) && seconds >= 0) latest.current = seconds
  }, [])
}
