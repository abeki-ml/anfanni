// The smaller admin tools: mentors, project reviews and lesson videos.
// Every call here is checked again by the server (role = admin), so hiding a button is never the only protection.

import { useState, type FormEvent } from 'react'
import { ExternalLink as ExternalIcon } from 'lucide-react'
import {
  Badge, Button, Card, CheckboxField, EmptyState, ErrorState, LoadingState, Notice, Section, SelectField, Table, TextField,
} from './ui'
import {
  adminLessons, adminMentorRequests, adminMentors, adminReviews, adminRunAlerts, adminSaveMentor, adminScoreReview, adminSendQueued, adminSetVideo, adminWhatsapp,
  type AdminLesson, type AdminMentor, type AdminReview,
} from '../lib/api'
import { formatChecked } from '../lib/format'
import { useLoad } from '../lib/useLoad'

function errorText(problem: unknown): string {
  return problem instanceof Error ? problem.message : 'Something went wrong.'
}

/* ---------- Mentors ---------- */

function MentorForm({ mentor, onDone, onCancel }: { mentor?: AdminMentor; onDone: () => void; onCancel?: () => void }) {
  const [name, setName] = useState(mentor?.name ?? '')
  const [title, setTitle] = useState(mentor?.title ?? '')
  const [areas, setAreas] = useState(mentor?.areas.join(', ') ?? '')
  const [number, setNumber] = useState(mentor?.whatsapp_number ?? '')
  const [hours, setHours] = useState(mentor?.available_hours ?? '')
  const [active, setActive] = useState(mentor?.is_active ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await adminSaveMentor(
        {
          name, title: title.trim() || null, areas: areas.split(',').map((a) => a.trim()).filter(Boolean), whatsapp_number: number,
          available_hours: hours.trim() || null, is_active: active,
        },
        mentor?.id,
      )
      onDone()
    } catch (problem) {
      setError(errorText(problem))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 md:grid-cols-2" noValidate>
      <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
      <TextField label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <TextField label="WhatsApp number" value={number} onChange={(e) => setNumber(e.target.value)} hint="International format, e.g. +2348012345678. Only logged-in learners can reach it, through a WhatsApp link." required />
      <TextField label="Areas of help" value={areas} onChange={(e) => setAreas(e.target.value)} hint="Comma separated, e.g. AI engineering, careers" />
      <TextField label="Available hours" value={hours} onChange={(e) => setHours(e.target.value)} hint="Leave empty until you decide. It is not invented." className="md:col-span-2" />
      <div className="md:col-span-2">
        <CheckboxField label="Show this mentor to learners" checked={active} onChange={(e) => setActive(e.target.checked)} />
      </div>
      {error && <Notice tone="error" className="md:col-span-2">{error}</Notice>}
      <div className="flex gap-3 md:col-span-2">
        <Button type="submit" loading={busy}>{mentor ? 'Save mentor' : 'Add mentor'}</Button>
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  )
}

export function MentorsPanel() {
  const mentors = useLoad(adminMentors, [])
  const requests = useLoad(adminMentorRequests, [])
  const [editing, setEditing] = useState<string | 'new' | null>(null)

  if (mentors.status === 'loading') return <LoadingState label="Loading mentors…" />
  if (mentors.status === 'error') return <ErrorState message={mentors.message} onRetry={mentors.retry} />
  const done = () => {
    setEditing(null)
    mentors.reload()
  }

  return (
    <div className="flex flex-col gap-10">
      <Section title="Mentors">
        {mentors.data.length === 0 && editing !== 'new' && (
          <EmptyState title="No mentors yet" message="Learners see the “Talk to a mentor” button only when at least one mentor is switched on." />
        )}
        <ul className="flex flex-col gap-3">
          {mentors.data.map((m) => (
            <li key={m.id} className="rounded-lg border border-line bg-surface p-4">
              {editing === m.id ? (
                <MentorForm mentor={m} onDone={done} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <p className="font-semibold">
                      {m.name} {m.is_active ? <Badge variant="success">Shown to learners</Badge> : <Badge variant="watch">Switched off</Badge>}
                    </p>
                    <p className="text-sm text-muted">{[m.title, m.whatsapp_number, m.available_hours].filter(Boolean).join(' · ')}</p>
                    <p className="text-sm text-muted">{m.request_count} request{m.request_count === 1 ? '' : 's'} so far</p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setEditing(m.id)}>Edit</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {editing === 'new' ? (
          <Card><MentorForm onDone={done} onCancel={() => setEditing(null)} /></Card>
        ) : (
          <div><Button variant="secondary" onClick={() => setEditing('new')}>Add a mentor</Button></div>
        )}
      </Section>

      <Section title="Recent “Talk to a mentor” requests">
        {requests.status === 'loading' && <LoadingState />}
        {requests.status === 'error' && <ErrorState message={requests.message} onRetry={requests.retry} />}
        {requests.status === 'ready' &&
          (requests.data.length === 0 ? (
            <EmptyState title="No requests yet" message="When a learner taps “Talk to a mentor”, a short summary appears here. No phone numbers or emails are shown." />
          ) : (
            <Table>
              <thead><tr><th>When</th><th>Learner</th><th>Mentor</th><th>Summary</th></tr></thead>
              <tbody>
                {requests.data.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{formatChecked(r.created_at)}</td>
                    <td>{r.learner}</td>
                    <td>{r.mentor}</td>
                    <td className="text-muted">{r.summary ?? 'No summary'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ))}
      </Section>
    </div>
  )
}

/* ---------- Project reviews ---------- */

function ReviewRow({ review, onChanged }: { review: AdminReview; onChanged: (r: AdminReview) => void }) {
  const [score, setScore] = useState(review.final_score?.toString() ?? '')
  const [checked, setChecked] = useState(review.reviewed_by_mentor)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    try {
      onChanged(await adminScoreReview(review.id, score.trim() === '' ? null : Number(score), checked))
    } catch (problem) {
      setError(errorText(problem))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={review.status === 'passed' ? 'success' : 'neutral'}>{review.status === 'passed' ? 'Passed' : review.status === 'needs_work' ? 'Needs work' : 'Submitted'}</Badge>
        {review.reviewed_by_mentor && <Badge variant="verified">Mentor reviewed</Badge>}
      </div>
      <p className="font-semibold">{review.project}</p>
      <p className="text-sm text-muted">
        {review.learner} · AI score {review.ai_score ?? 'none'}{review.final_score !== null ? ` · mentor score ${review.final_score}` : ''}
      </p>
      {review.ai_review?.summary && <p className="text-sm">{review.ai_review.summary}</p>}
      {review.writeup && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Learner&apos;s write-up</summary>
          <p className="mt-2 whitespace-pre-line text-muted">{review.writeup}</p>
        </details>
      )}
      {review.repo_url && (
        <a href={review.repo_url} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1.5 text-sm text-brand underline underline-offset-2">
          Open the project link <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
        </a>
      )}
      <div className="grid items-end gap-3 sm:grid-cols-[10rem_1fr_auto]">
        <TextField label="Your score (0 to 100)" inputMode="numeric" value={score} onChange={(e) => setScore(e.target.value)} />
        <CheckboxField label="I reviewed this myself" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <Button size="sm" onClick={save} loading={busy}>Save</Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  )
}

export function ReviewsPanel() {
  const page = useLoad(adminReviews, [])
  if (page.status === 'loading') return <LoadingState label="Loading submissions…" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />
  if (page.data.length === 0) {
    return <EmptyState title="No project submissions yet" message="When a learner submits a capstone project, the AI review appears here for you to confirm or change." />
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-2xl text-sm text-muted">
        The AI scores the write-up only. Your score replaces it. A passing score verifies the project&apos;s skills for that learner.
      </p>
      <ul className="flex flex-col gap-3">
        {page.data.map((r) => (
          <ReviewRow key={r.id} review={r} onChanged={(updated) => page.setData(page.data.map((x) => (x.id === updated.id ? updated : x)))} />
        ))}
      </ul>
    </div>
  )
}

/* ---------- Lesson videos ---------- */

function VideoRow({ lesson, onSaved }: { lesson: AdminLesson; onSaved: (l: AdminLesson) => void }) {
  const [id, setId] = useState(lesson.video_youtube_id ?? '')
  const [title, setTitle] = useState(lesson.video_title ?? '')
  const [creator, setCreator] = useState(lesson.video_creator ?? '')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      const saved = await adminSetVideo(lesson.id, {
        video_youtube_id: id.trim() || null, video_title: title.trim() || null, video_creator: creator.trim() || null,
      })
      onSaved({ ...lesson, ...saved })
      setMessage({ tone: 'success', text: 'Saved.' })
    } catch (problem) {
      setMessage({ tone: 'error', text: errorText(problem) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <p className="font-semibold">{lesson.title}</p>
      <p className="text-sm text-muted">{lesson.track} · module {lesson.module}</p>
      <div className="grid gap-3 md:grid-cols-3">
        <TextField label="YouTube video id" value={id} onChange={(e) => setId(e.target.value)} hint="The 11 characters after v= in the link" />
        <TextField label="Video title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <TextField label="Creator" value={creator} onChange={(e) => setCreator(e.target.value)} />
      </div>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={save} loading={busy}>Save video</Button>
        {message && <span role={message.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${message.tone === 'error' ? 'text-red-700 dark:text-red-300' : 'text-brand'}`}>{message.text}</span>}
      </div>
    </li>
  )
}

export function VideosPanel() {
  const page = useLoad(adminLessons, [])
  const [track, setTrack] = useState('')
  if (page.status === 'loading') return <LoadingState label="Loading lessons…" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />
  const tracks = [...new Set(page.data.map((l) => l.track))]
  const shown = page.data.filter((l) => !track || l.track === track)
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-2xl text-sm text-muted">
        Add a video only after you have watched it and checked that it teaches the lesson. Never paste a video id you have not opened. The creator is always credited.
      </p>
      <SelectField label="Track" value={track} onChange={(e) => setTrack(e.target.value)} className="max-w-xs">
        <option value="">All tracks</option>
        {tracks.map((t) => <option key={t} value={t}>{t}</option>)}
      </SelectField>
      <ul className="flex flex-col gap-3">
        {shown.map((l) => (
          <VideoRow key={l.id} lesson={l} onSaved={(saved) => page.setData(page.data.map((x) => (x.id === saved.id ? saved : x)))} />
        ))}
      </ul>
    </div>
  )
}


/* ---------- WhatsApp log ---------- */

const STATUS_BADGE: Record<string, 'success' | 'neutral' | 'warning' | 'closing'> = { delivered: 'success', sent: 'neutral', queued: 'warning', failed: 'closing' }

export function WhatsappPanel() {
  const page = useLoad(adminWhatsapp, [])
  const [busy, setBusy] = useState<'run' | 'send' | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  if (page.status === 'loading') return <LoadingState label="Loading the WhatsApp log…" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />
  const log = page.data
  const reload = page.reload // taken here, while TypeScript knows the page is ready

  async function run(kind: 'run' | 'send') {
    setBusy(kind)
    setMessage(null)
    try {
      if (kind === 'run') {
        const r = await adminRunAlerts()
        setMessage({ tone: 'success', text: `Checked every learner: ${r.matched} matches, ${r.alerts} new alerts (${r.sent} sent, ${r.queued} queued, ${r.failed} failed).` })
      } else {
        const r = await adminSendQueued()
        setMessage({ tone: 'success', text: `${r.sent} sent, ${r.failed} failed, ${r.still_queued} still waiting.` })
      }
      reload()
    } catch (problem) {
      setMessage({ tone: 'error', text: errorText(problem) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {log.configured && log.template_set ? (
        <Notice tone="success">WhatsApp is set up. Alerts are sent as approved templates, only to learners who opted in.</Notice>
      ) : (
        <Notice tone="warning">
          <p className="font-medium">WhatsApp is not fully set up, so alerts wait in the queue below.</p>
          <p>Add WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_TEMPLATE_NAME to backend/.env, restart the backend, then press “Send queued alerts”.</p>
        </Notice>
      )}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[['Opted in', log.opted_in], ['Queued', log.counts.queued], ['Sent', log.counts.sent], ['Delivered', log.counts.delivered], ['Failed', log.counts.failed]].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-line bg-surface p-4">
            <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => run('run')} loading={busy === 'run'}>Run matching and alerts now</Button>
        <Button variant="secondary" onClick={() => run('send')} loading={busy === 'send'} disabled={!log.configured}>Send queued alerts</Button>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {log.rows.length === 0 ? (
        <EmptyState title="No messages yet" message="When a learner who opted in matches a newly published opportunity, the alert appears here. Learners' phone numbers are never shown." />
      ) : (
        <Table>
          <thead><tr><th>When</th><th>Learner</th><th>About</th><th>Status</th><th>Note</th></tr></thead>
          <tbody>
            {log.rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{formatChecked(r.created_at)}</td>
                <td>{r.learner ?? 'Unknown'}</td>
                <td>{r.item ?? r.template ?? '-'}</td>
                <td><Badge variant={STATUS_BADGE[r.status] ?? 'neutral'}>{r.status}</Badge></td>
                <td className="text-muted">{r.template === 'inbound: STOP' ? 'Replied STOP: opted out' : (r.error ?? '')}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  )
}
