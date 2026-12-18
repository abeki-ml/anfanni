// One lesson: video (or a free course link), short notes, practice task, quiz and the AI tutor.

import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft, ArrowRight, BookOpen, CircleCheck, Clock, ExternalLink as ExternalIcon, VideoOff } from 'lucide-react'
import { ChatBox } from '../components/ChatBox'
import { Markdown } from '../components/Markdown'
import { MentorButton } from '../components/Mentor'
import { Quiz } from '../components/Quiz'
import { VideoEmbed } from '../components/VideoEmbed'
import { Badge, ButtonLink, Card, EmptyState, ErrorState, LoadingState, Notice, PageHeader, Section } from '../components/ui'
import { getLesson, streamTutor, type QuizResult } from '../lib/api'
import { useLoad } from '../lib/useLoad'
import { useTextOnly } from '../lib/textOnly'
import { CACHE } from '../lib/prefetch'

export default function Lesson() {
  const { id = '' } = useParams()
  const page = useLoad(() => getLesson(id), [id], { cache: CACHE.lesson })
  const [textOnly, setTextOnly] = useTextOnly()
  const [justFinished, setJustFinished] = useState<string | null>(null) // lesson id completed in this visit

  if (page.status === 'loading') return <LoadingState label="Loading lesson…" variant="page" />
  if (page.status === 'error') {
    return page.status_code === 404 ? (
      <EmptyState
        icon={BookOpen}
        title="Lesson not found"
        message="This lesson does not exist. Go back to the tracks and pick one."
        action={<ButtonLink to="/tracks">See all tracks</ButtonLink>}
      />
    ) : (
      <ErrorState message={page.message} onRetry={page.retry} />
    )
  }

  const lesson = page.data
  const setData = page.setData
  const completed = lesson.progress.completed || justFinished === lesson.id

  // Update the page in place (no reload), so the quiz result stays on screen.
  function onQuizDone(result: QuizResult) {
    if (result.completed) setJustFinished(lesson.id)
    setData({ ...lesson, progress: { completed: result.completed, best_score: result.best_score } })
  }

  return (
    <>
      <PageHeader
        title={lesson.title}
        eyebrow={
          <>
            <Link to={`/tracks/${lesson.track.slug}`} className="underline underline-offset-2 hover:text-ink">
              {lesson.track.title}
            </Link>
            {` · Module ${lesson.module.order}: ${lesson.module.title}`}
          </>
        }
        actions={
          <>
            {completed && <Badge variant="success">Completed</Badge>}
            {lesson.est_minutes && (
              <span className="inline-flex items-center gap-1 text-sm text-muted">
                <Clock aria-hidden="true" className="h-4 w-4" /> {lesson.est_minutes} min
              </span>
            )}
          </>
        }
      />

      <div className="flex flex-col gap-10">
        {/* Video or free course */}
        {lesson.video && (
          <div className="flex flex-col gap-3">
            <label className="inline-flex w-fit cursor-pointer items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={textOnly} onChange={(e) => setTextOnly(e.target.checked)} className="h-4 w-4 accent-primary" />
              Text-only mode (hides the video to save data)
            </label>
            {textOnly ? (
              <Notice tone="info">
                Video hidden to save data.{' '}
                {lesson.video.url && (
                  <a className="underline underline-offset-2" href={lesson.video.url} target="_blank" rel="noopener noreferrer">
                    Open it on YouTube
                  </a>
                )}{' '}
                when you are on Wi-Fi.
              </Notice>
            ) : (
              <VideoEmbed
                youtubeId={lesson.video.youtube_id}
                title={lesson.video.title}
                creator={lesson.video.creator}
                url={lesson.video.url}
                minutes={lesson.video.minutes}
              />
            )}
          </div>
        )}
        {!lesson.video && lesson.resource && lesson.resource.url && (
          <Card className="flex flex-col gap-2">
            <p className="text-sm font-medium text-muted">Free course for this lesson</p>
            <a
              href={lesson.resource.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-start gap-2 text-base font-semibold text-brand underline underline-offset-2"
            >
              {lesson.resource.title}
              <ExternalIcon aria-hidden="true" className="mt-1 h-4 w-4 shrink-0" />
            </a>
            {lesson.resource.creator && <p className="text-sm text-muted">By {lesson.resource.creator}. Opens in a new tab.</p>}
          </Card>
        )}
        {!lesson.video && !lesson.resource && (
          <p className="inline-flex items-center gap-2 text-sm text-muted">
            <VideoOff aria-hidden="true" className="h-4 w-4" /> No video has been added for this lesson yet. The notes below cover it.
          </p>
        )}

        <Section title="Notes">
          <Markdown>{lesson.notes_md}</Markdown>
        </Section>

        {lesson.practice_task_md && (
          <Section title="Practice task">
            <Card>
              <Markdown>{lesson.practice_task_md}</Markdown>
            </Card>
          </Section>
        )}

        {lesson.quiz.length > 0 && (
          <Section title="Quiz">
            <p className="-mt-2 text-sm text-muted">
              Score {lesson.pass_mark}% or more to complete the lesson.
              {lesson.progress.best_score !== null && ` Your best score so far: ${lesson.progress.best_score}%.`}
            </p>
            {/* key = lesson id, so the quiz resets when you move to the next lesson */}
            <Quiz key={lesson.id} lesson={lesson} onDone={onQuizDone} />
          </Section>
        )}

        <Section title="Ask the AI tutor">
          <p className="-mt-2 text-sm text-muted">Stuck on something? The tutor explains using this lesson's notes, and can answer wider tech questions too. It gives hints, not full answers to the quiz.</p>
          <ChatBox
            key={lesson.id}
            context={`tutor:${lesson.id}`}
            send={(message, onEvent) => streamTutor(lesson.id, message, onEvent)}
            label="Tutor"
            placeholder="Ask about this lesson…"
            suggestions={[`Explain "${lesson.title}" in simple words`, 'Give me an example from everyday life in Nigeria']}
            footer={<MentorButton />}
          />
        </Section>

        <nav aria-label="Lesson navigation" className="flex items-center justify-between gap-3 border-t border-line pt-6">
          {lesson.previous_lesson_id ? (
            <ButtonLink to={`/lessons/${lesson.previous_lesson_id}`} variant="secondary">
              <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Previous
            </ButtonLink>
          ) : (
            <span />
          )}
          {lesson.next_lesson_id ? (
            <ButtonLink to={`/lessons/${lesson.next_lesson_id}`} variant={completed ? 'primary' : 'secondary'}>
              Next lesson <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </ButtonLink>
          ) : (
            <span className="inline-flex items-center gap-2 text-sm text-muted">
              <CircleCheck aria-hidden="true" className="h-4 w-4" /> End of the lessons ready so far
            </span>
          )}
        </nav>
      </div>
    </>
  )
}
