// The "course" part of a track page: one full-course video with chapters you can jump to and tick off, your progress,
// starter and extra videos, free places to go deeper, and the printable certificate (Phase 15).
//
// The YouTube player is only loaded when you press play (until then you see a picture), so the page stays fast.
// We use YouTube's own player in its privacy mode (youtube-nocookie) and always credit the creator. We never copy a video.

import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Award, CircleCheck, ExternalLink as ExternalIcon, Play, CirclePlay } from 'lucide-react'
import { Badge, Button, ButtonLink, Card, CheckboxField, ErrorState, Notice, ProgressBar, Section, Skeleton, TextField } from './ui'
import {
  ApiError, getCertificateStatus, getCourse, issueCertificate, tickChapter,
  type CertificateStatus, type Course, type CourseChapter, type CourseVideo,
} from '../lib/api'
import { useAuth } from '../lib/authContext'
import { useLoad } from '../lib/useLoad'
import { usePositionSaver } from '../lib/videoPosition'

function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

const EMBED_ORIGIN = 'https://www.youtube-nocookie.com'

// The picture first, the real player only after a press. `start` jumps to a time; changing it reloads the player there.
export function LazyPlayer({ video, start = 0, play, onPlay, onTime }: { video: CourseVideo; start?: number; play: boolean; onPlay: () => void; onTime?: (seconds: number) => void }) {
  const [blocked, setBlocked] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)

  // YouTube tells the page when a video may not be played inside another website (error 101 or 150).
  useEffect(() => {
    if (!play) return
    const listen = (event: MessageEvent) => {
      if (event.origin !== EMBED_ORIGIN || event.source !== frame.current?.contentWindow || typeof event.data !== 'string') return
      try {
        const data = JSON.parse(event.data) as { event?: string; info?: number | { currentTime?: number } }
        if (data.event === 'onError' && (data.info === 101 || data.info === 150 || data.info === 153)) setBlocked(true)
        // YouTube reports the playing time about twice a second once we have said "listening": that is what we save.
        if (data.event === 'infoDelivery' && typeof data.info === 'object' && typeof data.info?.currentTime === 'number') onTime?.(data.info.currentTime)
      } catch {
        // not a message we understand
      }
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [play, onTime])

  const canEmbed = video.embeddable && !blocked
  return (
    <figure className="flex flex-col gap-3">
      <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-line bg-ink/5">
        {!canEmbed ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="max-w-sm text-sm text-muted">This video cannot be played inside Àǹfààní. You can watch it on YouTube.</p>
            <ButtonLink to={video.watch_url} target="_blank" rel="noopener noreferrer">
              <CirclePlay aria-hidden="true" className="h-4 w-4" /> Watch on YouTube
            </ButtonLink>
          </div>
        ) : play ? (
          <iframe
            ref={frame}
            key={`${video.youtube_id}-${start}`}
            className="h-full w-full"
            src={`${EMBED_ORIGIN}/embed/${encodeURIComponent(video.youtube_id)}?autoplay=1&rel=0&enablejsapi=1${start ? `&start=${Math.floor(start)}` : ''}`}
            title={video.title}
            allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening' }), EMBED_ORIGIN)}
          />
        ) : (
          <button type="button" onClick={onPlay} aria-label={`Play ${video.title}`} className="group absolute inset-0 flex items-center justify-center">
            <img
              src={`https://i.ytimg.com/vi/${encodeURIComponent(video.youtube_id)}/hqdefault.jpg`}
              alt=""
              loading="lazy"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white ring-4 ring-white/60 transition-transform group-hover:scale-105">
              <Play aria-hidden="true" className="h-6 w-6 translate-x-0.5" />
            </span>
          </button>
        )}
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        <span>
          {video.title}, by {video.creator}
        </span>
        <a href={video.watch_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-ink">
          Open on YouTube <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </a>
      </figcaption>
    </figure>
  )
}

function ChapterRow({ chapter, active, canTick, busy, onJump, onTick }: { chapter: CourseChapter; active: boolean; canTick: boolean; busy: boolean; onJump: () => void; onTick: () => void }) {
  return (
    <li className={`flex flex-col gap-1 rounded-lg border p-3 ${active ? 'border-brand/50 bg-brand/5' : 'border-line'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onJump}
          aria-label={`Play from ${clock(chapter.start_seconds)}: ${chapter.title}`}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-ink/5 px-2.5 font-mono text-sm tabular-nums hover:bg-ink/10"
        >
          <Play aria-hidden="true" className="h-3 w-3" /> {clock(chapter.start_seconds)}
        </button>
        <span className="min-w-0 flex-1 font-medium">
          {chapter.position}. {chapter.title}
        </span>
        {canTick && (
          <button
            type="button"
            role="checkbox"
            aria-checked={chapter.done}
            aria-label={`Done: ${chapter.title}`}
            disabled={busy}
            onClick={onTick}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium ring-1 transition-colors ${
              chapter.done ? 'bg-primary text-white ring-primary' : 'bg-surface text-ink ring-line hover:bg-ink/5'
            }`}
          >
            <CircleCheck aria-hidden="true" className="h-4 w-4" /> {chapter.done ? 'Done' : 'Mark done'}
          </button>
        )}
      </div>
      {chapter.summary && <p className="pl-1 text-sm text-muted">{chapter.summary}</p>}
    </li>
  )
}

export function CourseSection({ slug, trackTitle }: { slug: string; trackTitle: string }) {
  const { session } = useAuth()
  const page = useLoad(() => getCourse(slug), [slug, Boolean(session)], { cache: 'course' })
  if (page.status === 'loading') return <Skeleton className="aspect-video w-full" />
  if (page.status === 'error') return <ErrorState title="The course video could not load" message={page.message} onRetry={page.retry} />
  return <CourseBody course={page.data} slug={slug} trackTitle={trackTitle} loggedIn={Boolean(session)} />
}

function CourseBody({ course, slug, trackTitle, loggedIn }: { course: Course; slug: string; trackTitle: string; loggedIn: boolean }) {
  const main = course.videos.find((v) => v.kind === 'main')
  const others = course.videos.filter((v) => v.kind !== 'main')
  const [chapters, setChapters] = useState<CourseChapter[]>(main?.chapters ?? [])
  const [progress, setProgress] = useState(course.progress)
  const [jump, setJump] = useState<{ start: number; play: boolean }>({ start: 0, play: false })
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reportTime = usePositionSaver(main?.id ?? null, loggedIn && Boolean(main)) // saves where the video stopped, on the server
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#watch') document.getElementById('watch')?.scrollIntoView?.({ block: 'start' })
  }, [hash])

  async function toggle(chapter: CourseChapter) {
    setBusy(chapter.id)
    setError(null)
    try {
      const next = await tickChapter(chapter.id, !chapter.done)
      setChapters((current) => current.map((c) => (c.id === chapter.id ? { ...c, done: !c.done } : c)))
      setProgress(next)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save that. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  if (!main) {
    return (
      <Section title="Course video">
        <Notice>The full-course video for {trackTitle} is being added.</Notice>
      </Section>
    )
  }
  const activeId = (progress?.next ?? progress?.continue_from)?.id
  const resumeAt = loggedIn && (main.position_seconds ?? 0) > 5 ? (main.position_seconds as number) : 0
  const next = progress?.next ?? null
  return (
    <>
      <div id="watch" className="scroll-mt-20" />
      <Section title="Watch the full course">
        {loggedIn && next && (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-brand/40 bg-brand/5 p-4">
            <p className="font-semibold" data-testid="course-continue">Continue learning: {trackTitle} — Chapter {next.position}: {next.title}</p>
            <Button onClick={() => setJump({ start: resumeAt || next.start_seconds, play: true })}>
              {resumeAt ? `Resume the video at ${clock(resumeAt)}` : `Start chapter ${next.position}`}
            </Button>
          </div>
        )}
        <LazyPlayer video={main} start={jump.start} play={jump.play} onPlay={() => setJump({ start: resumeAt, play: true })} onTime={reportTime} />

        {progress && progress.total > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
              <span>
                {loggedIn ? 'Your progress' : 'Chapters'}: {progress.done} of {progress.total} chapters done
                {progress.needed_for_certificate ? ` · ${progress.needed_for_certificate} (80%) are needed for the certificate` : ''}
              </span>
              {progress.continue_from && (
                <Button size="sm" variant="secondary" onClick={() => setJump({ start: progress.continue_from!.start_seconds, play: true })}>
                  Continue from chapter {progress.continue_from.position}: {progress.continue_from.title}
                </Button>
              )}
            </div>
            <ProgressBar value={progress.percent} label={`Chapters done in ${trackTitle}`} />
          </div>
        )}
        {!loggedIn && (
          <Notice>
            <Link to="/auth?mode=signup" className="font-medium underline underline-offset-2">Sign up free</Link> to tick off chapters, keep your place and earn a certificate.
          </Notice>
        )}
        {error && <Notice tone="error">{error}</Notice>}

        <h3 className="text-base font-semibold">Chapters</h3>
        {chapters.length > 12 && <p className="text-sm text-muted">This is a long course with {chapters.length} chapters. Scroll the list; press a time to jump there.</p>}
        <ol className={`flex flex-col gap-2 ${chapters.length > 12 ? 'max-h-[34rem] overflow-y-auto pr-1' : ''}`} aria-label="Chapters">
          {chapters.map((chapter) => (
            <ChapterRow
              key={chapter.id}
              chapter={chapter}
              active={chapter.id === activeId}
              canTick={loggedIn}
              busy={busy === chapter.id}
              onJump={() => setJump({ start: chapter.start_seconds, play: true })}
              onTick={() => void toggle(chapter)}
            />
          ))}
        </ol>
        {chapters.length === 1 && chapters[0].title === 'Full course video' && (
          <p className="text-sm text-muted">The detailed chapter list for this course is being added. Until then, mark the whole course as done when you have watched it.</p>
        )}
      </Section>

      {others.length > 0 && (
        <Section title="More videos for this track">
          <div className="grid gap-6 sm:grid-cols-2">
            {others.map((video) => (
              <ExtraVideo key={video.id} video={video} />
            ))}
          </div>
        </Section>
      )}

      {course.go_deeper.length > 0 && (
        <Section title="Go deeper">
          <ul className="flex flex-col gap-2">
            {course.go_deeper.map((link) => (
              <li key={link.url}>
                <a href={link.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand underline underline-offset-2">
                  {link.label} <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
                </a>
                {link.note && <p className="text-sm text-muted">{link.note}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Next step: Build your portfolio">
        <Card className="flex flex-col items-start gap-3">
          <p className="text-muted">Watching is only the start. Build real practice projects, get feedback from an AI coach, and finish with a public portfolio and a CV.</p>
          <ButtonLink to="/build">Next step: Build your portfolio</ButtonLink>
        </Card>
      </Section>

      {loggedIn && <CertificatePanel slug={slug} progressKey={progress?.done ?? 0} />}
    </>
  )
}

// A starter or extra video: its chapters are listed so you can jump to a part, but they are not ticked and do not count for the certificate.
function ExtraVideo({ video }: { video: CourseVideo }) {
  const [jump, setJump] = useState<{ start: number; play: boolean }>({ start: 0, play: false })
  return (
    <div className="flex flex-col gap-2">
      <Badge variant={video.kind === 'starter' ? 'success' : 'neutral'}>{video.kind === 'starter' ? 'Start here' : 'Extra'}</Badge>
      <LazyPlayer video={video} start={jump.start} play={jump.play} onPlay={() => setJump({ start: 0, play: true })} />
      {video.chapters.length > 0 && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium">Jump to a part ({video.chapters.length} chapters)</summary>
          <ol className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto" aria-label={`Chapters of ${video.title}`}>
            {video.chapters.map((chapter) => (
              <li key={chapter.id}>
                <button
                  type="button"
                  onClick={() => setJump({ start: chapter.start_seconds, play: true })}
                  aria-label={`Play ${video.title} from ${clock(chapter.start_seconds)}: ${chapter.title}`}
                  className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-ink/5"
                >
                  <span className="shrink-0 font-mono text-xs tabular-nums text-muted">{clock(chapter.start_seconds)}</span>
                  <span>{chapter.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  )
}

/* ---------- Certificate ---------- */

export function CertificatePanel({ slug, progressKey }: { slug: string; progressKey: number }) {
  const page = useLoad(() => getCertificateStatus(slug), [slug, progressKey])
  if (page.status === 'loading') return <Skeleton className="h-40 w-full" />
  if (page.status === 'error') return <ErrorState title="Your certificate status could not load" message={page.message} onRetry={page.retry} />
  return (
    <Section title="Your certificate">
      <CertificateCard status={page.data} slug={slug} onIssued={page.reload} />
    </Section>
  )
}

function CertificateCard({ status, slug, onIssued }: { status: CertificateStatus; slug: string; onIssued: () => void }) {
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (status.certificate) {
    const c = status.certificate
    return (
      <Card className="flex flex-col items-start gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Award aria-hidden="true" className="h-5 w-5 text-brand" />
          <span className="font-semibold">Certificate {c.code}</span>
          <Badge variant={c.valid ? 'success' : 'warning'}>{c.valid ? 'Valid' : 'Revoked'}</Badge>
        </div>
        <p className="text-sm text-muted">Issued to {c.full_name} on {c.issued_at}. The name is locked. If it has a mistake, contact the Àǹfààní team.</p>
        <ButtonLink to={`/certificates/${c.code}`}>View, download or print</ButtonLink>
      </Card>
    )
  }

  async function issue() {
    setBusy(true)
    setError(null)
    try {
      await issueCertificate(slug, name, confirm)
      onIssued()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not issue the certificate. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex flex-col gap-4">
      <p className="text-sm text-muted">You earn a printable certificate when you finish all three things below.</p>
      <ul className="flex flex-col gap-2">
        {status.items.map((item) => (
          <li key={item.key} className="flex items-start gap-3">
            <CircleCheck aria-hidden="true" className={`mt-0.5 h-5 w-5 shrink-0 ${item.met ? 'text-brand' : 'text-muted/50'}`} />
            <span>
              <span className="font-medium">{item.label}</span>
              <span className="block text-sm text-muted">{item.met ? 'Done. ' : ''}{item.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      {status.eligible ? (
        <form
          className="flex flex-col gap-4 border-t border-line pt-4"
          onSubmit={(event) => {
            event.preventDefault()
            void issue()
          }}
        >
          <TextField
            label="Your full name, exactly as it should appear on the certificate"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={status.profile_name}
            autoComplete="name"
            required
          />
          <CheckboxField
            label="This is my full name, spelled exactly as I want it. I understand I cannot change it after the certificate is issued."
            checked={confirm}
            onChange={(e) => setConfirm(e.target.checked)}
          />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" loading={busy} disabled={!confirm || name.trim().length < 3} className="w-fit">
            Issue my certificate
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted">Finish the steps above and this is where you confirm your name.</p>
      )}
    </Card>
  )
}
