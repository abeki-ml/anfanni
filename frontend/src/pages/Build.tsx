// Build Portfolio: one place for practice projects, presenting your work and your CV (Phase 15).
//   1. Target role   2. Portfolio checklist (3 projects)   3. Build each project (the project page, with the AI Project Coach)
//   4. Present it    5. Public portfolio page             6. Your CV

import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Award, CircleCheck, FileText, Globe, Hammer, Sparkles, Target } from 'lucide-react'
import { Badge, Button, ButtonLink, Card, CheckboxField, EmptyState, ErrorState, LoadingState, Notice, PageHeader, ProgressBar, Section, TextAreaField, TextField } from '../components/ui'
import { Markdown } from '../components/Markdown'
import {
  ApiError, draftLinkedIn, getBuildHub, savePortfolioDetails, setTargetRole, startProject,
  type BuildHub, type BuildRole,
} from '../lib/api'
import { useLoad } from '../lib/useLoad'

const STATUS_TEXT: Record<string, string> = { in_progress: 'In progress', needs_work: 'Needs more work', ready: 'Ready', approved: 'Approved by the team' }

export default function Build() {
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const page = useLoad(() => getBuildHub(chosen), [chosen])
  if (page.status === 'loading') return <LoadingState label="Loading Build Portfolio…" variant="list" />
  if (page.status === 'error') {
    return <ErrorState message={page.status_code === 409 ? 'Finish creating your profile first (open Profile), then come back here.' : page.message} onRetry={page.retry} />
  }
  return <Hub hub={page.data} reload={page.reload} chosen={chosen} onChoose={setChosen} />
}

function Hub({ hub, reload, chosen, onChoose }: { hub: BuildHub; reload: () => void; chosen: string | undefined; onChoose: (slug: string) => void }) {
  const role = hub.role
  return (
    <>
      <PageHeader
        title="Build Portfolio"
        subtitle="Practice projects written like real job tasks, an AI coach to guide you, and a public portfolio and CV that show what you can do."
        actions={<ButtonLink to="/build/cv" variant="secondary"><FileText aria-hidden="true" className="h-4 w-4" /> Build your CV</ButtonLink>}
      />
      <div className="flex flex-col gap-12">
        <RoleStep hub={hub} chosen={chosen} onChoose={onChoose} reload={reload} />
        {role ? (
          <>
            <Checklist role={role} />
            <Section title="3. Build each project">
              <Card className="flex flex-col gap-2 text-muted">
                <p>Open a project above to see the brief, a setup guide, milestones that follow a real team's workflow, and the AI Project Coach. The coach gives hints first and never writes the project for you.</p>
                <p>When you are ready, you submit your GitHub link and a short write-up. The AI reviews it against the acceptance criteria. A capstone project is finally approved by the Àǹfààní team.</p>
              </Card>
            </Section>
            <PresentStep hub={hub} />
            <PortfolioStep hub={hub} />
          </>
        ) : (
          <EmptyState icon={Target} title="Choose your target role first" message="Pick the job you want, and we will show the three projects that prove you can do it." />
        )}
        <Section title="6. Your CV">
          <Card className="flex flex-col items-start gap-3">
            <p className="text-muted">One clean, ATS-friendly CV, pre-filled from your profile, projects and certificates. Everything is editable.</p>
            <ButtonLink to="/build/cv"><FileText aria-hidden="true" className="h-4 w-4" /> Open the CV builder</ButtonLink>
          </Card>
        </Section>
        {role && hub.certificates && hub.certificates.length > 0 && (
          <Notice tone="success">
            <Award aria-hidden="true" className="mr-1 inline h-4 w-4" /> You have {hub.certificates.length === 1 ? 'a certificate' : `${hub.certificates.length} certificates`}:{' '}
            {hub.certificates.map((code, i) => (
              <span key={code}>{i > 0 && ', '}<Link to={`/certificates/${code}`} className="font-medium underline underline-offset-2">{code}</Link></span>
            ))}
          </Notice>
        )}
      </div>
    </>
  )
}

/* ---------- 1. Target role ---------- */

function RoleStep({ hub, chosen, onChoose, reload }: { hub: BuildHub; chosen: string | undefined; onChoose: (slug: string) => void; reload: () => void }) {
  const selected = chosen ?? hub.target_role ?? hub.suggested_role ?? null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = hub.roles.find((r) => r.slug === selected)

  async function save(slug: string) {
    setBusy(true)
    setError(null)
    try {
      await setTargetRole(slug)
      onChoose(slug)
      reload()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your choice.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="1. Target role">
      <div role="radiogroup" aria-label="Target role" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {hub.roles.map((r) => (
          <button
            key={r.slug}
            type="button"
            role="radio"
            aria-checked={selected === r.slug}
            disabled={busy}
            onClick={() => void save(r.slug)}
            className={`flex min-h-12 items-center gap-2 rounded-lg border p-3 text-left font-medium transition-colors ${selected === r.slug ? 'border-brand bg-brand/5' : 'border-line hover:bg-ink/5'}`}
          >
            <Target aria-hidden="true" className="h-4 w-4 shrink-0 text-brand" /> {r.title}
          </button>
        ))}
      </div>
      {!hub.target_role && hub.suggested_role && <p className="text-sm text-muted">We suggest the role that matches your recommended track. Press it to confirm.</p>}
      {error && <Notice tone="error">{error}</Notice>}
      {current && (
        <Card className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">What employers look for in a {current.title}</h3>
          <ul className="list-disc pl-5 text-muted">
            {current.employers_look_for.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="text-sm text-muted">Linked track: <Link to={`/tracks/${current.track_slug}`} className="underline underline-offset-2">open the course</Link>. This is general guidance, not a job-market statistic.</p>
        </Card>
      )}
    </Section>
  )
}

/* ---------- 2. Checklist ---------- */

function Checklist({ role }: { role: BuildRole }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function open(briefId: string, projectId: string | null) {
    if (projectId) return navigate(`/build/projects/${projectId}`)
    setBusy(briefId)
    setError(null)
    try {
      const project = await startProject(briefId)
      navigate(`/build/projects/${project.id}`)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not open the project.')
      setBusy(null)
    }
  }

  return (
    <Section title="2. Portfolio checklist">
      <div className="flex flex-col gap-2">
        <p className="text-lg font-semibold" data-testid="portfolio-ready">Portfolio ready: {role.ready} of {role.total}</p>
        <ProgressBar value={(100 * role.ready) / role.total} label="Portfolio projects ready" />
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <ol className="flex flex-col gap-4">
        {role.items.map((item) => (
          <li key={item.level}>
            <Card className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={item.level === 'capstone' ? 'phase' : 'neutral'}>{item.level_label}</Badge>
                {item.counts && <Badge variant="success"><CircleCheck aria-hidden="true" className="h-3 w-3" /> Counts for your portfolio</Badge>}
                {item.project && !item.counts && <Badge variant="warning">{STATUS_TEXT[item.project.status]}</Badge>}
              </div>
              {item.brief ? (
                <>
                  <h3 className="text-lg font-semibold">{item.brief.title}</h3>
                  <p className="text-sm text-muted">{item.brief.client}</p>
                  <p className="text-sm text-muted">About {item.brief.est_hours} hours · {item.brief.tools.join(', ')}</p>
                  {item.level === 'capstone' && <p className="text-sm text-muted">The capstone counts after the Àǹfààní team approves it.</p>}
                  <Button className="w-fit" loading={busy === item.brief.id} onClick={() => void open(item.brief!.id, item.project?.id ?? null)}>
                    <Hammer aria-hidden="true" className="h-4 w-4" /> {item.project ? 'Continue this project' : 'Start this project'}
                  </Button>
                </>
              ) : (
                <p className="text-muted">This brief is being checked by the team and will appear here soon.</p>
              )}
            </Card>
          </li>
        ))}
      </ol>
    </Section>
  )
}

/* ---------- 4. Present it ---------- */

function PresentStep({ hub }: { hub: BuildHub }) {
  const [draft, setDraft] = useState<{ headline: string; about: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function makeDraft() {
    setBusy(true)
    setError(null)
    try {
      setDraft(await draftLinkedIn())
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not draft that. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="4. Present it">
      <p className="text-muted">Each finished project can become a case study (open the project and use “Draft my case study”). The AI uses only what you built and told it, and you edit and approve every word. These guides help you present everything else.</p>
      {[['A clean GitHub profile', hub.guides.github_profile], ['Talk about a project in an interview', hub.guides.interview]].map(([title, text]) => (
        <details key={title} className="rounded-lg border border-line p-4">
          <summary className="cursor-pointer font-medium">{title}</summary>
          <div className="mt-3"><Markdown>{text}</Markdown></div>
        </details>
      ))}
      <details className="rounded-lg border border-line p-4">
        <summary className="cursor-pointer font-medium">LinkedIn headline and About section</summary>
        <div className="mt-3 flex flex-col gap-4">
          <Markdown>{hub.guides.linkedin}</Markdown>
          <Button variant="secondary" className="w-fit" loading={busy} onClick={() => void makeDraft()}>
            <Sparkles aria-hidden="true" className="h-4 w-4" /> Draft a headline and About for me
          </Button>
          {error && <Notice tone="error">{error}</Notice>}
          {draft && (
            <Card className="flex flex-col gap-2">
              <p className="text-sm text-muted">This is a draft from your real profile and projects. Read it, fix anything that is not true, and make it your own.</p>
              <p className="font-semibold">{draft.headline}</p>
              <p className="whitespace-pre-wrap">{draft.about}</p>
            </Card>
          )}
        </div>
      </details>
    </Section>
  )
}

/* ---------- 5. Public portfolio ---------- */

function PortfolioStep({ hub }: { hub: BuildHub }) {
  const p = hub.profile
  const [headline, setHeadline] = useState(p.headline)
  const [bio, setBio] = useState(p.bio)
  const [github, setGithub] = useState(p.github_url)
  const [linkedin, setLinkedin] = useState(p.linkedin_url)
  const [skills, setSkills] = useState(p.skills.join(', '))
  const [showContact, setShowContact] = useState(p.show_contact)
  const [isPublic, setIsPublic] = useState(p.portfolio_public)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  async function save() {
    setBusy(true)
    setMessage(null)
    try {
      await savePortfolioDetails({
        headline, bio, github_url: github, linkedin_url: linkedin, show_contact: showContact, portfolio_public: isPublic,
        skills: skills.split(',').map((s) => s.trim()).filter(Boolean),
      })
      setMessage({ tone: 'success', text: 'Saved.' })
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Could not save.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section title="5. Public portfolio page">
      <p className="text-muted">Built from your headline, bio, skills, links, approved case studies and certificates. It is private until you switch it on.</p>
      <form className="flex max-w-2xl flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <TextField label="Headline" value={headline} maxLength={160} onChange={(e) => setHeadline(e.target.value)} placeholder="Aspiring data analyst in Ilorin" />
        <TextAreaField label="Short bio" value={bio} maxLength={600} onChange={(e) => setBio(e.target.value)} hint="Only true things. Practice projects are practice projects." />
        <TextField label="Skills (separate with commas)" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Excel, SQL, Python" />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="GitHub link" type="url" value={github} onChange={(e) => setGithub(e.target.value)} placeholder="https://github.com/your-name" />
          <TextField label="LinkedIn link" type="url" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder="https://www.linkedin.com/in/your-name" />
        </div>
        <CheckboxField label="Show my email address on my public page" hint="Off by default. Your phone number is never shown. Your downloaded CV is separate." checked={showContact} onChange={(e) => setShowContact(e.target.checked)} />
        <CheckboxField label="Show my portfolio publicly" hint="Anyone with the link can see it. Switch off any time." checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>Save</Button>
          <ButtonLink to={`/p/${p.username}`} variant="secondary"><Globe aria-hidden="true" className="h-4 w-4" /> Open my portfolio page</ButtonLink>
        </div>
      </form>
    </Section>
  )
}
