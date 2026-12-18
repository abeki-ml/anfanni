// "How well do I fit this?" on an opportunity page. Transparent on purpose: it shows what you already have,
// what is missing, and which lesson to take to close each gap.

import { Link } from 'react-router'
import { CircleCheck, CircleDashed } from 'lucide-react'
import { Card, ErrorState, LoadingState, Notice, ProgressBar } from './ui'
import { getMatch } from '../lib/api'
import { useAuth } from '../lib/authContext'
import { useLoad } from '../lib/useLoad'

function MatchBody({ id }: { id: string }) {
  const page = useLoad(() => getMatch(id), [id])
  if (page.status === 'loading') return <LoadingState label="Checking your match…" />
  if (page.status === 'error') {
    return page.status_code === 404 ? (
      <Notice>Save your profile to see how well you match.</Notice>
    ) : (
      <ErrorState title="Could not check your match" message={page.message} onRetry={page.retry} />
    )
  }
  const m = page.data
  if (!m.eligible) {
    return (
      <Card className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Your match</h2>
        <p className="text-sm text-muted">This one is not open to you based on your profile:</p>
        <ul className="list-disc pl-5 text-sm">
          {m.reasons_failed.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </Card>
    )
  }
  const todo = m.suggestions.filter((s) => s.module_title)
  const gaps = m.suggestions.filter((s) => !s.module_title)
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Your match</h2>
        <p className="text-3xl font-semibold">{m.score}%</p>
        <ProgressBar value={m.score} label="Match score" />
        {m.missing_skills.length > 0 && m.score_if_skills_added > m.score && (
          <p className="text-sm text-muted">Learn the missing skills to reach {m.score_if_skills_added}%.</p>
        )}
      </div>
      {m.matched_skills.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-sm">
          {m.matched_skills.map((skill) => (
            <li key={skill} className="flex items-center gap-2">
              <CircleCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-brand" /> You have: {skill}
            </li>
          ))}
        </ul>
      )}
      {todo.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-sm">
          {todo.map((s) => (
            <li key={s.skill} className="flex items-start gap-2">
              <CircleDashed aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <span>
                Missing: {s.skill}.{' '}
                <Link to={`/tracks/${s.track_slug}`} className="text-brand underline underline-offset-2">
                  Learn it in “{s.module_title}”
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      {gaps.length > 0 && (
        <p className="text-sm text-muted">No Àǹfààní lesson yet for: {gaps.map((g) => g.skill).join(', ')}.</p>
      )}
      {!m.has_profile_text && (
        <p className="text-sm text-muted">
          <Link to="/onboarding" className="text-brand underline underline-offset-2">
            Tell us about yourself
          </Link>{' '}
          for a more accurate match.
        </p>
      )}
    </Card>
  )
}

export function MatchCard({ id }: { id: string }) {
  const { session } = useAuth()
  if (!session) {
    return (
      <Card className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Your match</h2>
        <p className="text-sm text-muted">
          <Link to="/auth" className="text-brand underline underline-offset-2">
            Log in
          </Link>{' '}
          to see how well you match, and what to learn to qualify.
        </p>
      </Card>
    )
  }
  return <MatchBody id={id} />
}
