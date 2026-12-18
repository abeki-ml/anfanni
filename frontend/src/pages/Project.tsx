// A capstone project: the brief, the marking rubric, an AI build guide, and submitting your work for review.

import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { CircleCheck, Sparkles } from 'lucide-react'
import { Markdown } from '../components/Markdown'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Notice,
  PageHeader,
  Section,
  Table,
  TextAreaField,
  TextField,
} from '../components/ui'
import { ApiError, getProject, getProjectGuide, submitProject, type ProjectOut, type SubmissionOut } from '../lib/api'
import { useLoad } from '../lib/useLoad'
import { CACHE } from '../lib/prefetch'

export default function Project() {
  const { id = '' } = useParams()
  const page = useLoad(() => getProject(id), [id], { cache: CACHE.project })
  if (page.status === 'loading') return <LoadingState label="Loading project…" />
  if (page.status === 'error') {
    return page.status_code === 404 ? (
      <EmptyState title="Project not found" message="This project does not exist. Go back to your track to find it." />
    ) : (
      <ErrorState message={page.message} onRetry={page.retry} />
    )
  }
  return <ProjectView project={page.data} onSubmitted={(s) => page.setData({ ...page.data, submissions: [s, ...page.data.submissions] })} />
}

function ProjectView({ project, onSubmitted }: { project: ProjectOut; onSubmitted: (s: SubmissionOut) => void }) {
  const total = project.rubric.reduce((sum, line) => sum + line.max_points, 0)
  const passed = project.submissions.some((s) => s.status === 'passed')
  return (
    <>
      <PageHeader
        title={project.title}
        eyebrow={
          <Link to={`/tracks/${project.track.slug}`} className="underline underline-offset-2 hover:text-ink">
            {project.track.title} capstone
          </Link>
        }
        actions={passed ? <Badge variant="success">Passed</Badge> : undefined}
      />
      <div className="flex max-w-3xl flex-col gap-10">
        <Section title="The brief">
          <Markdown>{project.brief_md ?? ''}</Markdown>
        </Section>

        <Section title="How it is marked">
          <p className="-mt-2 text-sm text-muted">
            Score {project.pass_mark}% or more to pass. A pass adds these verified skills to your portfolio: {project.skills_verified.join(', ')}.
          </p>
          <Table>
            <thead>
              <tr>
                <th>Criterion</th>
                <th className="w-24">Points</th>
              </tr>
            </thead>
            <tbody>
              {project.rubric.map((line) => (
                <tr key={line.criterion}>
                  <td>
                    <span className="font-medium">{line.criterion}</span>
                    <span className="block text-muted">{line.description}</span>
                  </td>
                  <td>{line.max_points}</td>
                </tr>
              ))}
              <tr>
                <td className="font-medium">Total</td>
                <td className="font-medium">{total}</td>
              </tr>
            </tbody>
          </Table>
        </Section>

        <BuildGuide projectId={project.id} />
        <SubmitForm projectId={project.id} onSubmitted={onSubmitted} />

        {project.submissions.length > 0 && (
          <Section title="Your submissions">
            <ul className="flex flex-col gap-6">
              {project.submissions.map((submission) => (
                <li key={submission.id}>
                  <SubmissionCard submission={submission} />
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </>
  )
}

function BuildGuide({ projectId }: { projectId: string }) {
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setBusy(true)
    setError(null)
    try {
      setText((await getProjectGuide(projectId)).guide_md)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Need ideas or a plan?">
      <p className="-mt-2 text-sm text-muted">The AI suggests project ideas that fit Kwara and a step-by-step plan. It gives a plan, not the solution.</p>
      {error && <Notice tone="error">{error}</Notice>}
      {text ? (
        <Card>
          <Markdown>{text}</Markdown>
        </Card>
      ) : (
        <div>
          <Button variant="secondary" onClick={load} loading={busy}>
            <Sparkles aria-hidden="true" className="h-4 w-4" /> Get project ideas and a plan
          </Button>
        </div>
      )}
    </Section>
  )
}

function SubmitForm({ projectId, onSubmitted }: { projectId: string; onSubmitted: (s: SubmissionOut) => void }) {
  const [repo, setRepo] = useState('')
  const [writeup, setWriteup] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<{ repo?: string; writeup?: string }>({})

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const found: { repo?: string; writeup?: string } = {}
    if (repo.trim() && !/^https:\/\//i.test(repo.trim())) found.repo = 'The link must start with https://'
    if (writeup.trim().length < 50) found.writeup = 'Write at least 50 characters: what you built, how it works, and how you tested it.'
    setErrors(found)
    setError(null)
    if (found.repo || found.writeup) return
    setBusy(true)
    try {
      onSubmitted(await submitProject(projectId, { repo_url: repo.trim() || null, writeup: writeup.trim() }))
      setWriteup('')
      setRepo('')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Your text is still here, so try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="Submit your work">
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <Notice>
          The AI reads your write-up and your link. It <strong>cannot open your code</strong>, so describe what you built, show your test results, and say what you would improve.
          Anything the write-up does not show is scored low.
        </Notice>
        <TextField
          label="Link to your project (optional)"
          type="url"
          inputMode="url"
          placeholder="https://github.com/your-name/your-project"
          value={repo}
          error={errors.repo}
          onChange={(e) => setRepo(e.target.value)}
        />
        <TextAreaField
          label="Your write-up"
          hint="What it does, who it is for, how to run it, your test questions and results, and what you would improve. Do not include phone numbers or passwords."
          value={writeup}
          error={errors.writeup}
          maxLength={4000}
          rows={9}
          onChange={(e) => setWriteup(e.target.value)}
        />
        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <Button type="submit" loading={busy}>
            Submit for review
          </Button>
          {busy && <p className="mt-2 text-sm text-muted">Reviewing against the rubric. This can take up to a minute.</p>}
        </div>
      </form>
    </Section>
  )
}

function SubmissionCard({ submission }: { submission: SubmissionOut }) {
  const review = submission.review
  const passed = submission.status === 'passed'
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {passed ? <Badge variant="success">Passed</Badge> : <Badge variant="warning">Needs work</Badge>}
        <span className="text-xl font-semibold">{submission.score}%</span>
        <span className="text-sm text-muted">{submission.review_label}</span>
        {submission.overridden && <span className="text-sm text-muted">Score set by a mentor (AI said {submission.ai_score}%)</span>}
      </div>
      {passed && (
        <p className="inline-flex items-center gap-2 text-sm text-brand">
          <CircleCheck aria-hidden="true" className="h-4 w-4" /> These skills are now verified on your portfolio.
        </p>
      )}
      {review && (
        <>
          <p>{review.summary}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-sm font-medium text-muted">Strongest part</p>
              <p>{review.top_strength}</p>
            </div>
            <div>
              <p className="text-sm font-medium text-muted">Fix this first</p>
              <p>{review.top_fix}</p>
            </div>
          </div>
          <Table>
            <thead>
              <tr>
                <th>Criterion</th>
                <th className="w-20">Score</th>
              </tr>
            </thead>
            <tbody>
              {review.criteria.map((c) => (
                <tr key={c.criterion}>
                  <td>
                    <span className="font-medium">{c.criterion}</span>
                    <span className="block text-muted">{c.justification}</span>
                    <span className="block">Tip: {c.tip}</span>
                  </td>
                  <td className="whitespace-nowrap">
                    {c.score} / {c.max}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="text-sm text-muted">{review.note}</p>
        </>
      )}
    </Card>
  )
}
