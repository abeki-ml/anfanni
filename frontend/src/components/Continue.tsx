// "Continue learning: <track>, Chapter X: <title>": shown on the Learn page, the dashboard and the track page. It reads what the SERVER
// saved, so it is the same after a refresh, after logging out and in, and on another device.

import { ArrowRight } from 'lucide-react'
import { ButtonLink, Card } from './ui'
import type { LearningState } from '../lib/api'
import { clock, continueText } from '../lib/learning'

export function ContinueCard({ learning, compact = false }: { learning: LearningState; compact?: boolean }) {
  const text = continueText(learning)
  if (!text || !learning.active_track) return null
  const chapters = learning.chapters
  const resume = chapters && chapters.position_seconds > 5 ? chapters.position_seconds : 0
  return (
    <Card className="flex flex-col items-start gap-3 border-brand/40 bg-brand/5">
      <p className="text-lg font-semibold" data-testid="continue-text">{text}</p>
      {!compact && chapters && chapters.total > 0 && (
        <p className="text-sm text-muted">
          {chapters.done} of {chapters.total} chapters done{resume ? ` · your video resumes at ${clock(resume)}` : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <ButtonLink to={`/tracks/${learning.active_track.slug}#watch`}>
          Continue <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </ButtonLink>
        <ButtonLink to="/tracks" variant="secondary">Change track</ButtonLink>
      </div>
    </Card>
  )
}
