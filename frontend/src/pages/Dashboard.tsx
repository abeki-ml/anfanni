// The learner's home: what to do next and how far they have come.

import { Link } from 'react-router'
import { ArrowRight, Compass } from 'lucide-react'
import { Card, ButtonLink, ErrorState, LoadingState, PageHeader, ProgressBar, Section, SectionSkeleton } from '../components/ui'
import { PortfolioChecklist, WhatsNext } from '../components/Checklist'
import { ContinueCard } from '../components/Continue'
import { getDashboard, getEvents, getLearning, getMatches, getRoadmap } from '../lib/api'
import { formatEventWhen } from '../lib/format'
import { nextStep, percentDone } from '../lib/roadmap'
import { useLoad } from '../lib/useLoad'
import { CACHE } from '../lib/prefetch'

// "This week": events in the next 7 days. It is a bonus, so if it cannot load we simply show nothing.
function EventsThisWeek() {
  const events = useLoad(() => getEvents({ when: 'week' }), [], { cache: CACHE.eventsWeek })
  if (events.status === 'loading') return <SectionSkeleton title="Tech events this week" />
  if (events.status !== 'ready' || !Array.isArray(events.data.dated)) return null
  const items = events.data.dated.slice(0, 3)
  return (
    <Section title="Tech events this week" action={<Link to="/opportunities?tab=events" className="text-sm font-medium text-brand underline underline-offset-2">All events</Link>}>
      {items.length === 0 ? (
        <p className="text-sm text-muted">No upcoming events in the next 7 days. Check the events list for later dates.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((event) => (
            <li key={event.id}>
              <Link to={`/opportunities/${event.id}`} className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-ink/40">
                <span className="font-semibold">{event.title}</span>
                <span className="text-sm text-muted">
                  {event.event_start ? formatEventWhen(event.event_start, event.event_end, event.time_known) : ''}
                  {event.city ? ` · ${event.city}` : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

// "Your roadmap": progress and the next step, or an invitation to make one. A bonus, so a failure shows nothing.
function RoadmapCard() {
  const state = useLoad(getRoadmap, [], { cache: CACHE.roadmap })
  if (state.status === 'loading') return <SectionSkeleton title="Your roadmap" />
  if (state.status !== 'ready' || state.data.ai_available === undefined) return null
  const roadmap = state.data.roadmap
  if (!roadmap) {
    if (!state.data.ai_available) return null
    return (
      <Section title="Your roadmap">
        <Card className="flex flex-col items-start gap-3">
          <p className="max-w-xl text-muted">Tell us your goal, skills, hours and device. The AI builds a week-by-week plan you can tick off.</p>
          <ButtonLink to="/roadmap" variant="secondary">
            Make my roadmap
          </ButtonLink>
        </Card>
      </Section>
    )
  }
  const next = nextStep(roadmap)
  return (
    <Section title="Your roadmap" action={<Link to="/roadmap" className="text-sm font-medium text-brand underline underline-offset-2">Open</Link>}>
      <Link to="/roadmap" className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-ink/40">
        <span className="font-semibold">{roadmap.title}</span>
        <ProgressBar value={percentDone(roadmap)} label="Roadmap progress" />
        <span className="text-sm text-muted">
          {roadmap.progress.done} of {roadmap.progress.total} steps done{next ? ` · Next: ${next}` : ' · All done'}
        </span>
      </Link>
    </Section>
  )
}

// The score is already shown next to the title, so drop the repeated first sentence.
const detail = (explanation: string) => explanation.replace(/^You match \d+%\.\s*/, '')

// "Matches for you": the best-fitting open opportunities. A bonus too, so a failure shows nothing.
function BestMatches() {
  const matches = useLoad(getMatches, [], { cache: CACHE.matches })
  if (matches.status === 'loading') return <SectionSkeleton title="Matches for you" />
  if (matches.status !== 'ready' || !Array.isArray(matches.data)) return null
  const items = matches.data.filter((m) => m.type !== 'event').slice(0, 3)
  return (
    <Section title="Matches for you" action={<Link to="/opportunities" className="text-sm font-medium text-brand underline underline-offset-2">All opportunities</Link>}>
      {items.length === 0 ? (
        <p className="text-sm text-muted">No open opportunities match you yet. New ones are added regularly.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => (
            <li key={item.id}>
              <Link to={`/opportunities/${item.id}`} className="flex flex-col gap-1 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-ink/40">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold">{item.title}</span>
                  <span className="shrink-0 text-sm font-semibold text-brand">{item.score}% match</span>
                </span>
                {detail(item.explanation) && <span className="text-sm text-muted">{detail(item.explanation)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}

export default function Dashboard() {
  const page = useLoad(getDashboard, [], { cache: CACHE.dashboard })
  const learning = useLoad(getLearning, [], { cache: 'learning' })

  if (page.status === 'loading') return <LoadingState label="Loading your dashboard…" variant="list" />
  if (page.status === 'error') {
    return page.status_code === 404 ? (
      <ErrorState
        title="Your profile is not saved yet"
        message="Finish creating your profile first, then your dashboard will appear."
        onRetry={page.retry}
      />
    ) : (
      <ErrorState message={page.message} onRetry={page.retry} />
    )
  }

  const board = page.data
  const firstName = board.full_name.split(' ')[0]

  return (
    <>
      <PageHeader title={`Welcome, ${firstName}`} subtitle="Here is where you left off." />
      <div className="flex flex-col gap-10">
        {board.needs_onboarding && (
          <Card className="flex flex-col items-start gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-muted">
              <Compass aria-hidden="true" className="h-4 w-4" /> Find your track
            </div>
            <h2 className="text-xl font-semibold">Not sure where to start?</h2>
            <p className="max-w-xl text-muted">Tell us what you already know. We will recommend a track and show you exactly why.</p>
            <ButtonLink to="/onboarding">Find my track</ButtonLink>
          </Card>
        )}

        {learning.status === 'ready' && learning.data.active_track ? (
          <ContinueCard learning={learning.data} />
        ) : learning.status === 'ready' ? (
          <Card className="flex flex-col items-start gap-3">
            <h2 className="text-xl font-semibold">Choose your track</h2>
            <p className="max-w-xl text-muted">
              You follow one track at a time, and everything here (progress, portfolio checklist, AI Guide) is about it.
              {learning.data.recommended ? ` We recommend ${learning.data.recommended.title}.` : ''}
            </p>
            <ButtonLink to={learning.data.recommended ? `/tracks/${learning.data.recommended.slug}` : '/tracks'}>
              {learning.data.recommended ? `See ${learning.data.recommended.title}` : 'Browse the tracks'}
            </ButtonLink>
          </Card>
        ) : null}

        {learning.status === 'ready' && learning.data.whats_next && <WhatsNext guide={learning.data.whats_next} />}
        {learning.status === 'ready' && learning.data.checklist && <PortfolioChecklist plan={learning.data.checklist} />}

        <Section title="Next up">
          {board.next_lesson ? (
            <Card className="flex flex-col items-start gap-3">
              <p className="text-sm text-muted">
                {board.next_lesson.track_title} · {board.next_lesson.module_title}
              </p>
              <h3 className="text-xl font-semibold">{board.next_lesson.title}</h3>
              <ButtonLink to={`/lessons/${board.next_lesson.id}`}>
                {board.completed_lessons ? 'Continue' : 'Start lesson'} <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </ButtonLink>
            </Card>
          ) : (
            <Card className="flex flex-col items-start gap-3">
              <p className="text-muted">
                {board.completed_lessons
                  ? 'You have finished every lesson that is ready in your track. New lessons are being added.'
                  : 'Pick a track to see your next lesson here.'}
              </p>
              <ButtonLink to="/tracks" variant="secondary">
                Browse tracks
              </ButtonLink>
            </Card>
          )}
        </Section>

        <RoadmapCard />

        <Section title="Your progress" action={<Link to="/tracks" className="text-sm font-medium text-brand underline underline-offset-2">Browse tracks</Link>}>
          {board.tracks.length === 0 && <p className="text-sm text-muted">Your progress appears here once you start a track.</p>}
          <ul className="flex flex-col gap-3">
            {board.tracks.map((track) => (
              <li key={track.slug}>
                <Link to={`/tracks/${track.slug}`} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-ink/40">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-semibold">
                      {track.title}
                      {track.recommended && <span className="ml-2 text-xs font-medium text-brand">Recommended for you</span>}
                    </span>
                    <span className="shrink-0 text-sm text-muted">
                      {track.completed_count} of {track.lesson_count}
                    </span>
                  </div>
                  <ProgressBar
                    value={track.lesson_count ? (100 * track.completed_count) / track.lesson_count : 0}
                    label={`Progress in ${track.title}`}
                  />
                </Link>
              </li>
            ))}
          </ul>
        </Section>

        <BestMatches />

        <EventsThisWeek />
      </div>
    </>
  )
}
