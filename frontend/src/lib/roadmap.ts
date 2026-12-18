// Small pure helpers for the roadmap screens (kept out of the page so they can be tested alone).

import type { Roadmap, RoadmapStage } from './api'

export const DEVICE_LABELS: Record<string, string> = {
  phone_only: 'Phone only',
  laptop_sometimes: 'Laptop sometimes',
  laptop_daily: 'Laptop most days',
}

export const HOUR_CHOICES = [2, 3, 5, 8, 10, 15, 20, 30, 40]

// "Week 3" or "Weeks 1 to 3".
export function weeksLabel(stage: Pick<RoadmapStage, 'start_week' | 'end_week'>): string {
  return stage.start_week === stage.end_week ? `Week ${stage.start_week}` : `Weeks ${stage.start_week} to ${stage.end_week}`
}

// The first step you have not finished, in the order the plan lists them (stage by stage, then the project).
export function nextStep(roadmap: Roadmap): string | null {
  for (const stage of roadmap.stages) {
    const open = [...stage.topics, ...stage.lessons.map((l) => ({ ...l, text: l.title })), ...stage.practice].find((step) => !step.done)
    if (open) return open.text
  }
  return roadmap.project.done ? null : `Project: ${roadmap.project.title}`
}

export const percentDone = (roadmap: Roadmap): number =>
  roadmap.progress.total === 0 ? 0 : (roadmap.progress.done / roadmap.progress.total) * 100

// "Excel, spreadsheets" -> ["Excel", "spreadsheets"]. Empty parts and repeats are dropped.
export function parseSkills(text: string): string[] {
  const seen = new Set<string>()
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const key = part.toLowerCase()
      if (!part || seen.has(key)) return false
      seen.add(key)
      return true
    })
}
