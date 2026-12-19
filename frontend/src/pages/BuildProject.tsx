// One portfolio project (Step 3): the brief, the setup guide, milestones, the AI Project Coach, submitting for review,
// and (Step 4) the case study for the finished project.

import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { CircleCheck, ExternalLink as ExternalIcon, ImagePlus, Sparkles } from 'lucide-react'
import { Badge, Button, Card, CheckboxField, ErrorState, LoadingState, Notice, PageHeader, Section, TextAreaField, TextField } from '../components/ui'
import { ChatBox } from '../components/ChatBox'
import { Markdown } from '../components/Markdown'
import {
  ApiError, draftCaseStudy, getBuildProject, saveCaseStudy, streamCoach, submitBuildProject, tickMilestone,
  type BuildProject, type CaseStudy, type Milestone,
} from '../lib/api'
import { useAuth } from '../lib/authContext'
import { screenshotProblem, uploadScreenshot } from '../lib/screenshots'
import { useLoad } from '../lib/useLoad'

const STATUS: Record<BuildProject['status'], { label: string; variant: 'neutral' | 'warning' | 'success' | 'verified' }> = {
  in_progress: { label: 'In progress', variant: 'neutral' },
  needs_work: { label: 'Needs more work', variant: 'warning' },
  ready: { label: 'Ready', variant: 'success' },
  approved: { label: 'Approved by the team', variant: 'verified' },
}

export default function BuildProjectPage() {
  const { id = '' } = useParams()
  const page = useLoad(() => getBuildProject(id), [id])
  if (page.status === 'loading') return <LoadingState label="Loading your project…" variant="list" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />
  return <ProjectView project={page.data} />
}

function ProjectView({ project: initial }: { project: BuildProject }) {
  const [project, setProject] = useState(initial)
  const brief = project.brief
  const status = STATUS[project.status]

  return (
    <>
      <PageHeader
        title={brief.title}
        eyebrow={<><Link to="/build" className="underline underline-offset-2 hover:text-ink">Build Portfolio</Link> · {brief.level_label}</>}
        subtitle={brief.client}
        actions={<Badge variant={status.variant}>{status.label}</Badge>}
      />
      <div className="flex flex-col gap-12">
        <BriefCard project={project} />
        <details className="rounded-lg border border-line p-4">
          <summary className="cursor-pointer font-semibold">Setup guide: GitHub, folders, README, tools and free hosting</summary>
          <div className="mt-3"><Markdown>{project.setup_guide_md ?? ''}</Markdown></div>
        </details>
        <Milestones project={project} onChange={(milestones, count) => setProject({ ...project, milestones, milestones_done: count })} />
        <Section title="Your Project Coach">
          <p className="text-muted">Ask for a hint, paste an error, or say what you finished. The coach teaches like a senior colleague: hints first, never the whole project. It cannot see your code, so paste the lines or the error you need help with.</p>
          <ChatBox
            context={`coach:${project.id}`}
            send={(message, onEvent) => streamCoach(project.id, message, onEvent)}
            label="Project Coach"
            placeholder="Ask for a hint, or paste your error…"
            suggestions={['Where should I start?', 'Can I have a hint for the next milestone?', 'How do I write a good README?']}
            tall
          />
        </Section>
        <SubmitForm project={project} onDone={setProject} />
        {(project.status === 'ready' || project.status === 'approved') && <CaseStudyEditor project={project} />}
      </div>
    </>
  )
}

function BriefCard({ project }: { project: BuildProject }) {
  const b = project.brief
  return (
    <Section title="The brief">
      <Card className="flex flex-col gap-4">
        <Notice>{b.practice_note ?? 'This is a practice scenario. The client is not a real company.'}</Notice>
        {b.links_checked === false && <Notice tone="warning">Nobody has checked the links in this brief yet. If one does not open, search for the source by name, and tell your mentor so we can fix it.</Notice>}
        <div><h3 className="font-semibold">The business problem</h3><p className="text-muted">{b.problem}</p></div>
        <div><h3 className="font-semibold">Why it matters</h3><p className="text-muted">{b.why_it_matters}</p></div>
        <div>
          <h3 className="font-semibold">Data and resources</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {(b.resources ?? []).map((r) => (
              <li key={r.url}>
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand underline underline-offset-2">{r.label} <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" /></a>
                {r.note && <span className="block text-sm text-muted">{r.note}</span>}
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><h3 className="font-semibold">What to deliver</h3><ul className="list-disc pl-5 text-muted">{(b.deliverables ?? []).map((d) => <li key={d}>{d}</li>)}</ul></div>
          <div><h3 className="font-semibold">How “done” is judged</h3><ul className="list-disc pl-5 text-muted">{(b.acceptance ?? []).map((d) => <li key={d}>{d}</li>)}</ul></div>
        </div>
        <p className="text-sm text-muted">Tools: {b.tools.join(', ')}. Skills it proves: {b.skills.join(', ')}. About {b.est_hours} hours.</p>
      </Card>
    </Section>
  )
}

function Milestones({ project, onChange }: { project: BuildProject; onChange: (milestones: Milestone[], count: number) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function toggle(m: Milestone) {
    setBusy(m.key)
    setError(null)
    try {
      const out = await tickMilestone(project.id, m.key, !m.done)
      onChange(out.milestones, out.milestones_done)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save that.')
    } finally {
      setBusy(null)
    }
  }
  return (
    <Section title={`Milestones: ${project.milestones_done} of ${project.milestones.length} done`}>
      <p className="text-muted">The same order a real team works in. Tick each one when you finish it.</p>
      {error && <Notice tone="error">{error}</Notice>}
      <ol className="flex flex-col gap-2">
        {project.milestones.map((m, i) => (
          <li key={m.key} className="flex items-center gap-3 rounded-lg border border-line p-3">
            <button
              type="button"
              role="checkbox"
              aria-checked={m.done}
              aria-label={`${m.title}: ${m.done ? 'done' : 'not done'}`}
              disabled={busy === m.key}
              onClick={() => void toggle(m)}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ring-1 ${m.done ? 'bg-primary text-white ring-primary' : 'bg-surface ring-line hover:bg-ink/5'}`}
            >
              <CircleCheck aria-hidden="true" className="h-5 w-5" />
            </button>
            <span className="font-medium">{i + 1}. {m.title}</span>
          </li>
        ))}
      </ol>
    </Section>
  )
}

/* ---------- Submit for review ---------- */

function SubmitForm({ project, onDone }: { project: BuildProject; onDone: (project: BuildProject) => void }) {
  const { session } = useAuth()
  const [repo, setRepo] = useState(project.repo_url ?? '')
  const [live, setLive] = useState(project.live_url ?? '')
  const [text, setText] = useState(project.description ?? '')
  const [path, setPath] = useState<string | null>(project.screenshot_path)
  const [uploadNote, setUploadNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const locked = project.status === 'approved'

  async function pick(file: File | undefined) {
    if (!file) return
    const problem = screenshotProblem(file)
    if (problem) return setUploadNote(problem)
    if (!session) return
    setUploading(true)
    setUploadNote(null)
    try {
      setPath(await uploadScreenshot(session.user.id, file))
      setUploadNote(`Uploaded ${file.name}.`)
    } catch (e) {
      setUploadNote(e instanceof Error ? e.message : 'The upload did not work.')
    } finally {
      setUploading(false)
    }
  }

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      onDone(await submitBuildProject(project.id, { repo_url: repo.trim() || null, live_url: live.trim() || null, description: text.trim(), screenshot_path: path }))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not submit. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const review = project.review
  return (
    <Section title="Submit for review">
      {project.admin_note && <Notice tone="info"><strong>Note from the team:</strong> {project.admin_note}</Notice>}
      {project.status === 'approved' && <Notice tone="success">This project is approved and counts for your portfolio.</Notice>}
      {review && (
        <Card className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">AI review</h3>
            <Badge variant={review.ready ? 'success' : 'warning'}>{review.ready ? 'Ready' : 'Not ready yet'}</Badge>
            <span className="text-sm text-muted">{review.met} of {review.of} criteria met (you need {review.needed})</span>
          </div>
          <p>{review.summary}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><h4 className="text-sm font-semibold">Strengths</h4><ul className="list-disc pl-5 text-muted">{review.strengths.map((s) => <li key={s}>{s}</li>)}</ul></div>
            <div><h4 className="text-sm font-semibold">What to fix</h4>{review.fixes.length ? <ul className="list-disc pl-5 text-muted">{review.fixes.map((s) => <li key={s}>{s}</li>)}</ul> : <p className="text-muted">Nothing major.</p>}</div>
          </div>
          <details>
            <summary className="cursor-pointer text-sm font-medium">Criterion by criterion</summary>
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {review.criteria.map((c) => <li key={c.criterion}><strong>{c.met ? 'Met' : 'Not met'}:</strong> {c.criterion}<span className="block text-muted">{c.note}</span></li>)}
            </ul>
          </details>
          <p className="text-sm text-muted">{review.note}{project.brief.level === 'capstone' ? ' A capstone also needs the team’s approval.' : ''}</p>
        </Card>
      )}
      {!locked && (
        <form className="flex max-w-2xl flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
          <TextField label="GitHub repository link" type="url" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="https://github.com/you/your-project" />
          <TextField label="Live link (optional)" type="url" value={live} onChange={(e) => setLive(e.target.value)} placeholder="https://" hint="A deployed app, a published dashboard or report. Add at least one link." />
          <TextAreaField label="What did you build, and what did you find?" value={text} onChange={(e) => setText(e.target.value)} minLength={50} maxLength={3000} required hint="At least 50 characters. The reviewer only sees this and your links, so describe what each deliverable shows." />
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor="shot">Screenshot (optional, image only, up to 2 MB)</label>
            <div className="flex flex-wrap items-center gap-3">
              <input id="shot" type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="text-sm" onChange={(e) => void pick(e.target.files?.[0])} />
              {uploading && <span className="text-sm text-muted">Uploading…</span>}
              {path && <span className="inline-flex items-center gap-1 text-sm text-brand"><ImagePlus aria-hidden="true" className="h-4 w-4" /> Screenshot attached</span>}
            </div>
            {uploadNote && <p className="text-sm text-muted">{uploadNote}</p>}
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" loading={busy} className="w-fit">{project.review ? 'Submit again for review' : 'Submit for review'}</Button>
        </form>
      )}
    </Section>
  )
}

/* ---------- Case study (Step 4) ---------- */

const BLANK: CaseStudy = { problem: '', tools: '', what_i_did: '', result: '' }

function CaseStudyEditor({ project }: { project: BuildProject }) {
  const [study, setStudy] = useState<CaseStudy>(project.case_study ?? project.case_study_draft ?? BLANK)
  const [approved, setApproved] = useState(project.case_study_approved)
  const [busy, setBusy] = useState<'draft' | 'save' | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  async function draft() {
    setBusy('draft')
    setMessage(null)
    try {
      setStudy((await draftCaseStudy(project.id)).draft)
      setApproved(false)
      setMessage({ tone: 'success', text: 'Draft ready. Read every line, fix anything that is not true, then approve it.' })
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not draft that.' })
    } finally {
      setBusy(null)
    }
  }
  async function save() {
    setBusy('save')
    setMessage(null)
    try {
      await saveCaseStudy(project.id, { ...study, approved })
      setMessage({ tone: 'success', text: approved ? 'Saved and approved. It now appears on your public portfolio (if your portfolio is switched on).' : 'Saved as a draft. It is not on your public page until you approve it.' })
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not save.' })
    } finally {
      setBusy(null)
    }
  }
  const set = (key: keyof CaseStudy) => (e: { target: { value: string } }) => setStudy({ ...study, [key]: e.target.value })

  return (
    <Section title="Your case study">
      <p className="text-muted">A short story of the project for your portfolio. The AI drafts it using only what you built and wrote. It never adds numbers, users or results you did not give it.</p>
      <Button variant="secondary" className="w-fit" loading={busy === 'draft'} onClick={() => void draft()}>
        <Sparkles aria-hidden="true" className="h-4 w-4" /> Draft my case study
      </Button>
      <form className="flex max-w-2xl flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <TextAreaField label="The client's problem" value={study.problem} onChange={set('problem')} maxLength={900} />
        <TextAreaField label="Tools I used" value={study.tools} onChange={set('tools')} maxLength={500} />
        <TextAreaField label="What I did" value={study.what_i_did} onChange={set('what_i_did')} maxLength={1200} />
        <TextAreaField label="Result" value={study.result} onChange={set('result')} maxLength={900} />
        <CheckboxField label="I have read this, it is true, and I approve it for my public portfolio." checked={approved} onChange={(e) => setApproved(e.target.checked)} />
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <Button type="submit" loading={busy === 'save'} className="w-fit">Save case study</Button>
      </form>
    </Section>
  )
}
