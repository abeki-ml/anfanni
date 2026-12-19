// The learning tracks: the list (beginner to advanced) and one page per track.

import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowRight, BookOpen, CircleCheck, Clock, Laptop } from 'lucide-react'
import { Badge, Button, ButtonLink, Card, ConfirmDialog, EmptyState, ErrorState, LoadingState, Notice, PageHeader, ProgressBar, Section, Table } from '../components/ui'
import { PortfolioChecklist, WhatsNext } from '../components/Checklist'
import { ContinueCard } from '../components/Continue'
import { ApiError, getLearning, getTrack, getTracks, setActiveTrack } from '../lib/api'
import { useAuth } from '../lib/authContext'
import { useLoad } from '../lib/useLoad'
import { CACHE } from '../lib/prefetch'
import { CourseSection } from '../components/Course'

export function TrackList() {
  const page = useLoad(getTracks, [], { cache: CACHE.tracks })
  const { session } = useAuth()
  const learning = useLoad(getLearning, [Boolean(session)], { cache: 'learning', skip: !session })
  const active = learning.status === 'ready' ? learning.data.active_track : null
  return (
    <>
      <PageHeader
        title="Learning tracks"
        subtitle="Pick a path. Each lesson has a short note, a video or free course, a quiz and a practice task. Start free, on your phone if that is what you have."
      />
      {learning.status === 'ready' && active && (
        <div className="mb-10 flex flex-col gap-3">
          <ContinueCard learning={learning.data} />
          <p className="text-sm text-muted">You follow one track at a time. The other tracks below are for browsing. Open one and press "Switch to this track" to change; your progress here is saved and comes back if you switch back.</p>
        </div>
      )}
      {page.status === 'loading' && <LoadingState label="Loading tracks…" variant="grid" />}
      {page.status === 'error' && <ErrorState message={page.message} onRetry={page.retry} />}
      {page.status === 'ready' &&
        (page.data.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No tracks yet"
            message="The learning content has not been loaded. An admin needs to run the seed command (see the README)."
          />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {page.data.map((track) => (
              <li key={track.slug}>
                <Link
                  to={`/tracks/${track.slug}`}
                  className="group flex h-full flex-col gap-3 rounded-lg border border-line bg-surface p-5 transition-colors hover:border-ink/40"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    {track.level && <span className="text-xs font-medium uppercase tracking-wide text-muted">{track.level}</span>}
                    {track.slug === active?.slug && <Badge variant="success">Your track</Badge>}
                  </div>
                  <h2 className="text-xl font-semibold">{track.title}</h2>
                  <p className="text-sm text-muted">{track.summary}</p>
                  <dl className="mt-auto flex flex-col gap-1 pt-2 text-sm text-muted">
                    <div className="flex items-center gap-2">
                      <BookOpen aria-hidden="true" className="h-4 w-4" />
                      <dt className="sr-only">Content</dt>
                      <dd>
                        {track.module_count} modules, {track.lesson_count} lessons ready
                      </dd>
                    </div>
                    <div className="flex items-center gap-2">
                      <Laptop aria-hidden="true" className="h-4 w-4" />
                      <dt className="sr-only">Device</dt>
                      <dd>{track.device_needed}</dd>
                    </div>
                  </dl>
                  <span className="inline-flex items-center gap-1 text-sm font-semibold text-brand">
                    View track <ArrowRight aria-hidden="true" className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ))}
    </>
  )
}

export function TrackPage() {
  const { slug = '' } = useParams()
  const { session } = useAuth()
  const page = useLoad(() => getTrack(slug), [slug, Boolean(session)], { cache: CACHE.track })
  const learning = useLoad(getLearning, [Boolean(session)], { cache: 'learning', skip: !session })
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const current = learning.status === 'ready' ? learning.data.active_track : undefined // undefined = not known yet, null = no active track

  // "Start learning" saves the active track on the server AT ONCE. If another track is active, the learner is asked first.
  async function start(confirm = false) {
    setStarting(true)
    setStartError(null)
    try {
      await setActiveTrack(slug, confirm)
      setConfirming(false)
      if (learning.status === 'ready') learning.reload()
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && !confirm) setConfirming(true)
      else setStartError(error instanceof ApiError ? error.message : 'Could not save your choice. Please try again.')
    } finally {
      setStarting(false)
    }
  }

  if (page.status === 'loading') return <LoadingState label="Loading track…" variant="page" />
  if (page.status === 'error') {
    return page.status_code === 404 ? (
      <EmptyState
        icon={BookOpen}
        title="Track not found"
        message="That track does not exist. Go back and pick one from the list."
        action={<ButtonLink to="/tracks">See all tracks</ButtonLink>}
      />
    ) : (
      <ErrorState message={page.message} onRetry={page.retry} />
    )
  }

  const track = page.data
  // A learner follows ONE track. Any other track is a preview: no player, chapters, progress, checklist or certificate.
  const preview = Boolean(session && current && current.slug !== slug)
  const percent = track.lesson_count ? (100 * track.completed_count) / track.lesson_count : 0

  return (
    <>
      <PageHeader
        title={track.title}
        subtitle={track.summary ?? undefined}
        eyebrow={
          <>
            <Link to="/tracks" className="underline underline-offset-2 hover:text-ink">All tracks</Link>
            {track.level ? ` · ${track.level}` : ''}
          </>
        }
        actions={
          !session ? (
            <ButtonLink to="/auth?mode=signup">Sign up to start</ButtonLink>
          ) : current === undefined ? null : current?.slug === slug ? (
            <ButtonLink to="#watch">Continue learning</ButtonLink> // never "Start learning" again for the track you follow
          ) : current ? (
            <Button loading={starting} onClick={() => void start(false)}>Switch to this track</Button>
          ) : (
            <Button loading={starting} onClick={() => void start(false)}>Start learning</Button>
          )
        }
      />
      {startError && <Notice tone="error" className="mb-6">{startError}</Notice>}
      {preview && current && (
        <Notice tone="info" className="mb-6" data-testid="preview-notice">
          You follow <strong>{current.title}</strong>. This is a preview of {track.title}: your chapters, progress, portfolio checklist and certificate show only for the track you follow. Press "Switch to this track" to change.
        </Notice>
      )}
      {confirming && current && (
        <ConfirmDialog
          title={`Change your track to ${track.title}?`}
          confirmLabel={`Yes, switch to ${track.title}`}
          onConfirm={() => void start(true)}
          onCancel={() => setConfirming(false)}
          busy={starting}
        >
          <p>You follow one track at a time. Right now that is <strong>{current.title}</strong>.</p>
          <p>Your progress in {current.title} is saved but hidden. If you switch back later, you continue exactly where you stopped.</p>
          <p>Your dashboard, portfolio checklist and target role will change to {track.title}.</p>
        </ConfirmDialog>
      )}

      <div className="flex flex-col gap-10">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="flex flex-col gap-1">
            <h2 className="text-sm font-medium text-muted">Who it is for</h2>
            <p>{track.who_its_for}</p>
          </Card>
          <Card className="flex flex-col gap-1">
            <h2 className="text-sm font-medium text-muted">Device</h2>
            <p>{track.device_needed}</p>
          </Card>
        </div>

        {session && !preview && track.lesson_count > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex justify-between text-sm text-muted">
              <span>Your progress</span>
              <span>
                {track.completed_count} of {track.lesson_count} lessons
              </span>
            </div>
            <ProgressBar value={percent} label={`Progress in ${track.title}`} />
          </div>
        )}

        {session && learning.status === 'ready' && current?.slug === slug && learning.data.whats_next && <WhatsNext guide={learning.data.whats_next} />}
        {session && learning.status === 'ready' && current?.slug === slug && learning.data.checklist && <PortfolioChecklist plan={learning.data.checklist} />}

        {!preview && <CourseSection slug={track.slug} trackTitle={track.title} />}

        <Section title="Modules">
          <ol className="flex flex-col gap-4">
            {track.modules.map((module) => (
              <li key={module.id}>
                <Card className="flex flex-col gap-3">
                  <div>
                    <h3 className="text-base font-semibold">
                      Module {module.order}. {module.title}
                    </h3>
                    <p className="mt-1 text-sm text-muted">{module.summary}</p>
                  </div>
                  {module.lessons.length === 0 ? (
                    <p className="inline-flex items-center gap-2 text-sm text-muted">
                      <Clock aria-hidden="true" className="h-4 w-4" /> Lessons for this module are being added.
                    </p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-line border-t border-line">
                      {module.lessons.map((lesson) => (
                        <li key={lesson.id}>
                          <Link
                            to={`/lessons/${lesson.id}`}
                            className="flex min-h-11 items-center gap-3 py-2.5 text-base hover:text-brand"
                          >
                            {lesson.completed && !preview ? (
                              <CircleCheck aria-label="Completed" className="h-5 w-5 shrink-0 text-brand" />
                            ) : (
                              <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border border-line" />
                            )}
                            <span className="min-w-0 flex-1">
                              {module.order}.{lesson.order} {lesson.title}
                            </span>
                            {lesson.has_video && <Badge>Video</Badge>}
                            {lesson.est_minutes && <span className="shrink-0 text-sm text-muted">{lesson.est_minutes} min</span>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </li>
            ))}
          </ol>
        </Section>

        {track.tools.length > 0 && (
          <Section title="What you will learn to use">
            <Table>
              <tbody>
                {track.tools.map((row) => (
                  <tr key={row.label}>
                    <th scope="row" className="w-40 align-top !normal-case !tracking-normal !text-sm !font-medium !text-ink">
                      {row.label}
                    </th>
                    <td>{row.items.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="text-sm text-muted">Everything listed is free to use.</p>
          </Section>
        )}
      </div>
    </>
  )
}
