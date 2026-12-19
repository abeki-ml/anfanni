import type { LearningState } from './api'

// 75 -> "1:15", 3735 -> "1:02:15"
export function clock(seconds: number): string {
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

// "Continue learning: Data Analysis — Chapter 36: How to use DAX in Power BI"
export function continueText(learning: LearningState): string | null {
  if (!learning.active_track) return null
  const next = learning.chapters?.next
  return next
    ? `Continue learning: ${learning.active_track.title} — Chapter ${next.position}: ${next.title}`
    : `Continue learning: ${learning.active_track.title}`
}
