// The learner's portfolio checklist and the "what's next" guide (Phase 21). Both are read from the server, so they are the same on the
// dashboard, on the track page and on every device.

import { useState } from 'react'
import { useNavigate } from 'react-router'
import { ArrowRight, CircleCheck, Hammer } from 'lucide-react'
import { Badge, Button, ButtonLink, Card, Notice, ProgressBar, Section } from './ui'
import { ApiError, startProject, type PlanItem, type PortfolioPlan, type WhatsNextGuide } from '../lib/api'

const STATUS_VARIANT: Record<PlanItem['status'], 'neutral' | 'warning' | 'success' | 'watch' | 'verified'> = {
  not_started: 'neutral', in_progress: 'warning', in_review: 'watch', done: 'success', coming_soon: 'watch',
}

export function PortfolioChecklist({ plan }: { plan: PortfolioPlan }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function open(item: PlanItem) {
    if (item.project_id) return navigate(`/build/projects/${item.project_id}`)
    if (!item.brief_id) return
    setBusy(item.level)
    setError(null)
    try {
      navigate(`/build/projects/${(await startProject(item.brief_id)).id}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not open the project.')
      setBusy(null)
    }
  }

  return (
    <Section title={`Your portfolio checklist (${plan.role.title})`}>
      <div className="flex flex-col gap-2">
        <p className="text-lg font-semibold" data-testid="portfolio-ready">Portfolio ready: {plan.ready} of {plan.total}</p>
        <ProgressBar value={(100 * plan.ready) / plan.total} label="Portfolio projects ready" />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <ol className="flex flex-col gap-3">
        {plan.items.map((item) => (
          <li key={item.level}>
            <Card className="flex flex-col gap-2" data-testid={`plan-${item.level}`}>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={item.level === 'capstone' ? 'phase' : 'neutral'}>{item.level_label}</Badge>
                <Badge variant={STATUS_VARIANT[item.status]}>{item.status_label}</Badge>
                {item.status !== 'coming_soon' && item.status !== 'done' && <span className="text-sm text-muted">Start {item.when_to_start}</span>}
              </div>
              {item.title ? (
                <>
                  <h3 className="text-base font-semibold">{item.title}</h3>
                  <p className="text-sm text-muted">{item.description}</p>
                  <div>
                    <Button size="sm" variant={item.status === 'not_started' || item.status === 'in_progress' ? 'primary' : 'secondary'} loading={busy === item.level} onClick={() => void open(item)}>
                      <Hammer aria-hidden="true" className="h-4 w-4" />
                      {item.status === 'not_started' ? 'Start with the Project Coach' : item.status === 'in_progress' ? 'Continue with the Project Coach' : 'Open the project'}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted">This project is being prepared and will appear here soon.</p>
              )}
            </Card>
          </li>
        ))}
      </ol>
    </Section>
  )
}

const BUTTONS: Record<string, string> = { projects: 'Open my projects', present: 'Present my work', cv: 'Build my CV', apply: 'See my matches' }

export function WhatsNext({ guide }: { guide: WhatsNextGuide }) {
  if (!guide.show) return null
  const done = guide.steps.filter((s) => s.done).length
  return (
    <Section title="You've finished — here's what's next">
      <p className="text-muted">You have ticked at least 80% of the chapters. Four steps turn what you learned into a job. {done} of {guide.steps.length} done.</p>
      <ol className="flex flex-col gap-3">
        {guide.steps.map((step, index) => (
          <li key={step.key}>
            <Card className="flex flex-wrap items-center gap-3" data-testid={`next-${step.key}`}>
              <span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${step.done ? 'bg-primary text-white' : 'bg-ink/10'}`}>
                {step.done ? <CircleCheck className="h-5 w-5" /> : index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{step.title}{step.done && <span className="sr-only"> (done)</span>}</p>
                <p className="text-sm text-muted">{step.detail}</p>
              </div>
              <ButtonLink to={step.to} variant={step.done ? 'secondary' : 'primary'} size="sm">
                {BUTTONS[step.key]} <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </ButtonLink>
            </Card>
          </li>
        ))}
      </ol>
    </Section>
  )
}
