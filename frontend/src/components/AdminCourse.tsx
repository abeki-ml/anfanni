// Admin tools for Phase 15: course videos and chapters, project briefs, capstone approvals and certificates.
// Every call is checked again by the server (role = admin), so hiding a button is never the only protection.

import { useState } from 'react'
import { ExternalLink as ExternalIcon } from 'lucide-react'
import { Badge, Button, Card, CheckboxField, EmptyState, ErrorState, LoadingState, Notice, Section, SelectField, TextAreaField, TextField } from './ui'
import {
  adminBriefs, adminCapstones, adminCertificates, adminCourse, adminDecide, adminFixCertificateName, adminParseChapters, adminPatchVideo,
  adminRestoreCertificate, adminRevokeCertificate, adminSaveBrief, adminSaveChapters,
  type AdminBrief, type AdminCapstone, type AdminCertificate, type BriefForm, type CourseVideo,
} from '../lib/api'
import { useLoad } from '../lib/useLoad'

const errorText = (problem: unknown) => (problem instanceof Error ? problem.message : 'Something went wrong.')

function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`
}

/* ---------- Course videos and chapters ---------- */

type Row = { id?: string; title: string; start_seconds: number; summary: string }

function VideoEditor({ video, onSaved }: { video: CourseVideo; onSaved: () => void }) {
  const [rows, setRows] = useState<Row[]>(video.chapters.map((c) => ({ id: c.id, title: c.title, start_seconds: c.start_seconds, summary: c.summary ?? '' })))
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  async function readPaste() {
    setBusy('parse')
    setMessage(null)
    try {
      const parsed = await adminParseChapters(paste)
      // keep what is already written when a chapter starts at the same second
      setRows(parsed.map((p) => {
        const old = rows.find((r) => r.start_seconds === p.start_seconds)
        return { id: old?.id, title: p.title, start_seconds: p.start_seconds, summary: old?.summary ?? '' }
      }))
      setMessage({ tone: 'success', text: `${parsed.length} chapters read. Add a 2 to 3 line summary to each, then press Save chapters.` })
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    } finally {
      setBusy(null)
    }
  }
  async function save() {
    setBusy('save')
    setMessage(null)
    try {
      await adminSaveChapters(video.id, rows.map((r) => ({ id: r.id, title: r.title, start_seconds: r.start_seconds, summary: r.summary.trim() || null })))
      setMessage({ tone: 'success', text: 'Chapters saved.' })
      onSaved()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    } finally {
      setBusy(null)
    }
  }
  async function toggleEmbed() {
    setBusy('embed')
    try {
      await adminPatchVideo(video.id, { embeddable: !video.embeddable })
      onSaved()
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) })
    } finally {
      setBusy(null)
    }
  }
  const change = (i: number, patch: Partial<Row>) => setRows((current) => current.map((r, n) => (n === i ? { ...r, ...patch } : r)))

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={video.kind === 'main' ? 'success' : 'neutral'}>{video.kind}</Badge>
        <span className="font-semibold">{video.title}</span>
        <span className="text-sm text-muted">by {video.creator}</span>
        <a href={video.watch_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm underline underline-offset-2">Open on YouTube <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" /></a>
      </div>
      <CheckboxField label="Can be played inside Àǹfààní" hint="Switch off if YouTube does not allow embedding: learners then get a Watch on YouTube button." checked={video.embeddable} disabled={busy === 'embed'} onChange={() => void toggleEmbed()} />
      {video.kind === 'main' && (
        <>
          <TextAreaField label="Paste the chapter list from the video's description" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'0:00 Introduction\n5:30 Setting up\n1:02:15 Final project'} hint="Open the video on YouTube, expand the description, copy the lines that start with a time. Times must go up." />
          <Button variant="secondary" className="w-fit" loading={busy === 'parse'} disabled={!paste.trim()} onClick={() => void readPaste()}>Read the chapters</Button>
          <ol className="flex flex-col gap-3">
            {rows.map((r, i) => (
              <li key={r.id ?? `${r.start_seconds}-${i}`} className="flex flex-col gap-2 rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-ink/5 px-2 py-1 font-mono text-sm">{clock(r.start_seconds)}</span>
                  <input aria-label={`Chapter ${i + 1} title`} className="min-h-9 min-w-0 flex-1 rounded-md border border-line bg-surface px-2" value={r.title} onChange={(e) => change(i, { title: e.target.value })} />
                </div>
                <textarea aria-label={`Chapter ${i + 1} summary`} className="min-h-16 rounded-md border border-line bg-surface p-2 text-sm" value={r.summary} onChange={(e) => change(i, { summary: e.target.value })} placeholder="2 to 3 lines about what this chapter covers. Write only what the chapter really covers: the AI tutor repeats it." maxLength={900} />
              </li>
            ))}
          </ol>
          {rows.length === 1 && rows[0].title === 'Full course video' && <Notice>This course still has the single placeholder chapter. Paste the real chapter list above to replace it.</Notice>}
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
          <Button className="w-fit" loading={busy === 'save'} onClick={() => void save()}>Save chapters</Button>
        </>
      )}
      {video.kind !== 'main' && message && <Notice tone={message.tone}>{message.text}</Notice>}
    </Card>
  )
}

export function CoursePanel() {
  const page = useLoad(adminCourse, [])
  if (page.status === 'loading') return <LoadingState label="Loading the course videos…" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />
  return (
    <div className="flex flex-col gap-10">
      <Notice>Each track has one full-course video. Learners tick its chapters. Chapter times and summaries must match the real video: copy the times from the video's description and write the summaries yourself after watching.</Notice>
      {page.data.map((track) => (
        <Section key={track.slug} title={track.title}>
          {track.videos.length === 0 ? <p className="text-muted">No videos yet. Run python -m app.seed.</p> : track.videos.map((v) => <VideoEditor key={v.id} video={v} onSaved={page.reload} />)}
        </Section>
      ))}
    </div>
  )
}

/* ---------- Project briefs ---------- */

const ROLES = [
  ['data-analyst', 'Data Analyst'], ['ai-automation-specialist', 'AI Automation Specialist'], ['ai-engineer', 'AI Engineer'],
  ['ml-engineer', 'ML Engineer'], ['digital-marketer-ai', 'Digital Marketer (AI)'],
]
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

function BriefEditor({ brief, onDone, onCancel }: { brief?: AdminBrief; onDone: () => void; onCancel: () => void }) {
  const [form, setForm] = useState({
    role: brief?.role ?? 'data-analyst', level: brief?.level ?? 'beginner', title: brief?.title ?? '', client: brief?.client ?? '',
    problem: brief?.problem ?? '', why: brief?.why_it_matters ?? '',
    resources: (brief?.resources ?? []).map((r) => `${r.label} | ${r.url} | ${r.note ?? ''}`).join('\n'),
    deliverables: (brief?.deliverables ?? []).join('\n'), acceptance: (brief?.acceptance ?? []).join('\n'),
    tools: (brief?.tools ?? []).join(', '), skills: (brief?.skills ?? []).join(', '), hours: String(brief?.est_hours ?? ''), verified: brief?.is_verified ?? false,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value })

  async function save() {
    setBusy(true)
    setError(null)
    const body: BriefForm = {
      role: form.role, level: form.level, title: form.title, client: form.client, problem: form.problem, why_it_matters: form.why,
      resources: lines(form.resources).map((l) => {
        const [label = '', url = '', note = ''] = l.split('|').map((p) => p.trim())
        return { label, url, note }
      }),
      deliverables: lines(form.deliverables), acceptance: lines(form.acceptance),
      tools: form.tools.split(',').map((t) => t.trim()).filter(Boolean), skills: form.skills.split(',').map((t) => t.trim()).filter(Boolean),
      est_hours: form.hours ? Number(form.hours) : null, is_verified: form.verified,
    }
    try {
      await adminSaveBrief(brief?.id ?? null, body)
      onDone()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="flex flex-col gap-4 rounded-lg border border-line p-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Role" value={form.role} onChange={set('role')}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
        <SelectField label="Level" value={form.level} onChange={set('level')}><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="capstone">Capstone</option></SelectField>
      </div>
      <TextField label="Title" value={form.title} onChange={set('title')} />
      <TextField label="Practice client" value={form.client} onChange={set('client')} hint="Must say it is a practice scenario, for example “A bakery in Ilorin (practice scenario, not a real company)”." />
      <TextAreaField label="Business problem" value={form.problem} onChange={set('problem')} />
      <TextAreaField label="Why it matters" value={form.why} onChange={set('why')} />
      <TextAreaField label="Resources: one per line as  Label | https://link | note" value={form.resources} onChange={set('resources')} hint="Only real, public sources. Open every link before you verify." />
      <TextAreaField label="Deliverables (one per line)" value={form.deliverables} onChange={set('deliverables')} />
      <TextAreaField label="Acceptance criteria (one per line)" value={form.acceptance} onChange={set('acceptance')} hint="The AI review judges one line at a time, so write each as something that can be checked." />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Tools (commas)" value={form.tools} onChange={set('tools')} />
        <TextField label="Skills it proves (commas)" value={form.skills} onChange={set('skills')} />
        <TextField label="Estimated hours" type="number" min={1} max={200} value={form.hours} onChange={set('hours')} />
      </div>
      <CheckboxField label="I opened every link and it works. Show this brief to learners and the AI." checked={form.verified} onChange={(e) => setForm({ ...form, verified: e.target.checked })} />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2"><Button type="submit" loading={busy}>Save brief</Button><Button variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </form>
  )
}

export function BriefsPanel() {
  const page = useLoad(adminBriefs, [])
  const [editing, setEditing] = useState<AdminBrief | 'new' | null>(null)
  if (page.status === 'loading') return <LoadingState label="Loading the briefs…" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />
  const done = () => { setEditing(null); page.reload() }
  return (
    <div className="flex flex-col gap-6">
      <Notice>Learners and the AI see a brief only after you tick “I opened every link and it works”. Every brief must be a practice scenario with real, public data sources.</Notice>
      <Button className="w-fit" onClick={() => setEditing('new')}>New brief</Button>
      {editing === 'new' && <BriefEditor onDone={done} onCancel={() => setEditing(null)} />}
      {page.data.length === 0 && <EmptyState title="No briefs yet" message="Run python -m app.seed to load the 15 starter briefs." />}
      <ul className="flex flex-col gap-3">
        {page.data.map((b) => (
          <li key={b.id}>
            {editing && editing !== 'new' && editing.id === b.id ? (
              <BriefEditor brief={b} onDone={done} onCancel={() => setEditing(null)} />
            ) : (
              <Card className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{ROLES.find(([v]) => v === b.role)?.[1] ?? b.role}</Badge><Badge>{b.level_label}</Badge>
                  <Badge variant={b.is_verified ? 'verified' : 'warning'}>{b.is_verified ? 'Verified' : 'Not verified: hidden from learners'}</Badge>
                </div>
                <h3 className="font-semibold">{b.title}</h3>
                <ul className="text-sm">{(b.resources ?? []).map((r) => <li key={r.url}><a href={r.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{r.label}</a></li>)}</ul>
                <Button variant="secondary" size="sm" className="w-fit" onClick={() => setEditing(b)}>Check and edit</Button>
              </Card>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ---------- Capstones and certificates ---------- */

function CapstoneRow({ item, onDone }: { item: AdminCapstone; onDone: () => void }) {
  const [note, setNote] = useState(item.admin_note ?? '')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function decide(decision: 'approve' | 'needs_work') {
    setBusy(decision)
    setError(null)
    try {
      await adminDecide(item.id, decision, note)
      onDone()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{item.learner}</span><Badge>{item.level}</Badge><Badge variant={item.status === 'approved' ? 'verified' : 'neutral'}>{item.status.replace('_', ' ')}</Badge>
        {item.review && <Badge variant={item.review.ready ? 'success' : 'warning'}>AI: {item.review.met} of {item.review.of} criteria</Badge>}
      </div>
      <p className="font-medium">{item.title}</p>
      <p className="whitespace-pre-wrap text-sm text-muted">{item.description}</p>
      <div className="flex flex-wrap gap-4 text-sm">
        {item.repo_url && <a href={item.repo_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Repository</a>}
        {item.live_url && <a href={item.live_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Live project</a>}
        {item.screenshot_url && <a href={item.screenshot_url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Screenshot</a>}
      </div>
      {item.review && <p className="text-sm text-muted">AI summary: {item.review.summary}</p>}
      <TextAreaField label="Note to the learner (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button loading={busy === 'approve'} disabled={item.status === 'approved'} onClick={() => void decide('approve')}>Approve</Button>
        <Button variant="secondary" loading={busy === 'needs_work'} onClick={() => void decide('needs_work')}>Send back for more work</Button>
      </div>
    </Card>
  )
}

function CertificateRow({ item, onDone }: { item: AdminCertificate; onDone: () => void }) {
  const [name, setName] = useState(item.full_name)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function run(label: string, action: () => Promise<unknown>) {
    setBusy(label)
    setError(null)
    try {
      await action()
      onDone()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(null)
    }
  }
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono font-semibold">{item.code}</span><Badge variant={item.valid ? 'success' : 'warning'}>{item.valid ? 'Valid' : 'Revoked'}</Badge>
        <span className="text-sm text-muted">{item.track} · {item.issued_at} · @{item.username}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <TextField label="Name on the certificate (locked for the learner)" value={name} onChange={(e) => setName(e.target.value)} className="min-w-64 flex-1" />
        <Button variant="secondary" loading={busy === 'name'} disabled={name.trim() === item.full_name} onClick={() => void run('name', () => adminFixCertificateName(item.id, name))}>Correct name</Button>
      </div>
      {item.valid ? (
        <div className="flex flex-wrap items-end gap-2">
          <TextField label="Reason for revoking (private)" value={reason} onChange={(e) => setReason(e.target.value)} className="min-w-64 flex-1" />
          <Button variant="danger" loading={busy === 'revoke'} onClick={() => void run('revoke', () => adminRevokeCertificate(item.id, reason))}>Revoke</Button>
        </div>
      ) : (
        <div className="flex items-center gap-3"><span className="text-sm text-muted">Reason: {item.revoked_reason ?? 'none given'}</span><Button variant="secondary" size="sm" loading={busy === 'restore'} onClick={() => void run('restore', () => adminRestoreCertificate(item.id))}>Restore</Button></div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Card>
  )
}

export function ApprovalsPanel() {
  const projects = useLoad(adminCapstones, [])
  const certificates = useLoad(adminCertificates, [])
  const reloadBoth = () => {
    if (projects.status === 'ready') projects.reload()
    if (certificates.status === 'ready') certificates.reload()
  }
  return (
    <div className="flex flex-col gap-10">
      <Section title="Submitted projects">
        {projects.status === 'loading' && <LoadingState label="Loading projects…" />}
        {projects.status === 'error' && <ErrorState message={projects.message} onRetry={projects.retry} />}
        {projects.status === 'ready' && (projects.data.length === 0
          ? <EmptyState title="Nothing submitted yet" message="Projects appear here after a learner submits them. Capstone projects count towards a certificate only after you approve them." />
          : <ul className="flex flex-col gap-3">{projects.data.map((p) => <li key={p.id}><CapstoneRow item={p} onDone={reloadBoth} /></li>)}</ul>)}
      </Section>
      <Section title="Certificates">
        {certificates.status === 'loading' && <LoadingState label="Loading certificates…" />}
        {certificates.status === 'error' && <ErrorState message={certificates.message} onRetry={certificates.retry} />}
        {certificates.status === 'ready' && (certificates.data.length === 0
          ? <EmptyState title="No certificates yet" message="A certificate is issued when a learner finishes the chapters, passes the quizzes and has an approved capstone." />
          : <ul className="flex flex-col gap-3">{certificates.data.map((c) => <li key={c.id}><CertificateRow item={c} onDone={reloadBoth} /></li>)}</ul>)}
      </Section>
    </div>
  )
}
