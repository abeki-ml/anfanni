// The CV builder (Step 6): pre-filled from your profile, projects and certificates; everything is editable; a live preview;
// "Download PDF" uses the browser's print window (choose "Save as PDF"). One ATS-friendly layout: a single column, plain
// headings, no tables and no images, one or two A4 pages. Your phone number and email appear ONLY on the CV you download.

import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Printer, Sparkles } from 'lucide-react'
import { Button, Card, CheckboxField, ErrorState, LoadingState, Notice, PageHeader, Section, TextAreaField, TextField } from '../components/ui'
import { ApiError, draftCvBullets, draftCvSummary, getCv, saveCv, type CvDoc, type CvEntry } from '../lib/api'
import { useLoad } from '../lib/useLoad'

export default function CvPage() {
  const page = useLoad(getCv, [])
  if (page.status === 'loading') return <LoadingState label="Opening your CV…" variant="list" />
  if (page.status === 'error') return <ErrorState message={page.status_code === 409 ? 'Finish creating your profile first (open Profile).' : page.message} onRetry={page.retry} />
  return <Editor initial={page.data.cv} />
}

const EMPTY: CvEntry = { title: '', place: '', dates: '', details: '' }
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

function Editor({ initial }: { initial: CvDoc }) {
  const [cv, setCv] = useState<CvDoc>(initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const [skillsText, setSkillsText] = useState(initial.skills.join(', '))

  // Tell the printer: A4 portrait, normal margins.
  useEffect(() => {
    const style = document.createElement('style')
    style.textContent = '@page { size: A4 portrait; margin: 16mm; }'
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  const set = <K extends keyof CvDoc>(key: K, value: CvDoc[K]) => setCv((current) => ({ ...current, [key]: value }))
  const fail = (e: unknown, fallback: string) => setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : fallback })

  async function save() {
    setBusy('save')
    setMessage(null)
    try {
      await saveCv({ ...cv, skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean) })
      setMessage({ tone: 'success', text: 'Saved.' })
    } catch (e) {
      fail(e, 'Could not save your CV.')
    } finally {
      setBusy(null)
    }
  }
  async function aiSummary() {
    setBusy('summary')
    setMessage(null)
    try {
      set('summary', (await draftCvSummary()).summary)
      setMessage({ tone: 'success', text: 'Draft added. Read it and edit anything that is not true.' })
    } catch (e) {
      fail(e, 'Could not draft that.')
    } finally {
      setBusy(null)
    }
  }
  async function aiBullets(projectId: string) {
    setBusy(projectId)
    setMessage(null)
    try {
      const { bullets } = await draftCvBullets(projectId)
      set('projects', cv.projects.map((p) => (p.id === projectId ? { ...p, bullets } : p)))
      setMessage({ tone: 'success', text: 'Bullet points added. Edit them so they are true and in your own words.' })
    } catch (e) {
      fail(e, 'Could not draft that.')
    } finally {
      setBusy(null)
    }
  }
  const setEntry = (key: 'education' | 'experience' | 'volunteering', index: number, field: keyof CvEntry, value: string) =>
    set(key, cv[key].map((entry, i) => (i === index ? { ...entry, [field]: value } : entry)))

  const entryEditor = (key: 'education' | 'experience' | 'volunteering', title: string, optional: boolean) => (
    <Section title={`${title}${optional ? ' (optional)' : ''}`}>
      {cv[key].map((entry, i) => (
        <Card key={i} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Title" value={entry.title} onChange={(e) => setEntry(key, i, 'title', e.target.value)} />
            <TextField label="Place" value={entry.place} onChange={(e) => setEntry(key, i, 'place', e.target.value)} />
          </div>
          <TextField label="Dates" value={entry.dates} onChange={(e) => setEntry(key, i, 'dates', e.target.value)} placeholder="2023 to 2024" />
          <TextAreaField label="Details" value={entry.details} onChange={(e) => setEntry(key, i, 'details', e.target.value)} />
          <Button variant="ghost" size="sm" className="w-fit" onClick={() => set(key, cv[key].filter((_, n) => n !== i))}>Remove</Button>
        </Card>
      ))}
      {cv[key].length < 8 && <Button variant="secondary" className="w-fit" onClick={() => set(key, [...cv[key], { ...EMPTY }])}>Add {title.toLowerCase()}</Button>}
    </Section>
  )

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Your CV"
          eyebrow={<Link to="/build" className="underline underline-offset-2 hover:text-ink">Build Portfolio</Link>}
          subtitle="Pre-filled from what we know. Change anything. Only add things that are true: never invent jobs, dates or results."
          actions={
            <>
              <Button variant="secondary" loading={busy === 'save'} onClick={() => void save()}>Save</Button>
              <Button onClick={() => window.print()}><Printer aria-hidden="true" className="h-4 w-4" /> Download PDF</Button>
            </>
          }
        />
        {message && <Notice tone={message.tone} className="mb-6">{message.text}</Notice>}
      </div>
      <div className="grid gap-10 lg:grid-cols-2 print:block">
        <form className="flex flex-col gap-8 print:hidden" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <Section title="Contact">
            <p className="text-sm text-muted">These appear on your downloaded CV only. Clear any you do not want to share.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Full name" value={cv.name} onChange={(e) => set('name', e.target.value)} />
              <TextField label="Email" type="email" value={cv.email} onChange={(e) => set('email', e.target.value)} />
              <TextField label="Phone" value={cv.phone} onChange={(e) => set('phone', e.target.value)} />
              <TextField label="Location" value={cv.location} onChange={(e) => set('location', e.target.value)} />
              <TextField label="GitHub" value={cv.github} onChange={(e) => set('github', e.target.value)} />
              <TextField label="LinkedIn" value={cv.linkedin} onChange={(e) => set('linkedin', e.target.value)} />
            </div>
          </Section>
          <Section title="Professional summary">
            <TextAreaField label="Summary" value={cv.summary} onChange={(e) => set('summary', e.target.value)} maxLength={900} hint="2 to 3 sentences." />
            <Button variant="secondary" className="w-fit" loading={busy === 'summary'} onClick={() => void aiSummary()}><Sparkles aria-hidden="true" className="h-4 w-4" /> Draft with AI from my real data</Button>
          </Section>
          <Section title="Skills">
            <TextField label="Skills (separate with commas)" value={skillsText} onChange={(e) => setSkillsText(e.target.value)} />
          </Section>
          <Section title="Projects">
            {cv.projects.length === 0 && <p className="text-muted">Finished projects from Build Portfolio appear here.</p>}
            {cv.projects.map((p) => (
              <Card key={p.id} className="flex flex-col gap-3">
                <CheckboxField label={<strong>{p.title}</strong>} checked={p.include} onChange={(e) => set('projects', cv.projects.map((x) => (x.id === p.id ? { ...x, include: e.target.checked } : x)))} />
                <TextAreaField label="Bullet points (one per line)" value={p.bullets.join('\n')} onChange={(e) => set('projects', cv.projects.map((x) => (x.id === p.id ? { ...x, bullets: lines(e.target.value).slice(0, 5) } : x)))} />
                <Button variant="secondary" size="sm" className="w-fit" loading={busy === p.id} onClick={() => void aiBullets(p.id)}><Sparkles aria-hidden="true" className="h-4 w-4" /> Draft bullets with AI</Button>
              </Card>
            ))}
          </Section>
          <Section title="Certificates">
            <TextAreaField label="One per line" value={cv.certificates.join('\n')} onChange={(e) => set('certificates', lines(e.target.value))} />
          </Section>
          {entryEditor('education', 'Education', false)}
          {entryEditor('experience', 'Experience', true)}
          {entryEditor('volunteering', 'Volunteering', true)}
          <Button type="submit" loading={busy === 'save'} className="w-fit">Save my CV</Button>
        </form>

        <div>
          <h2 className="mb-3 text-xl font-semibold print:hidden">Live preview</h2>
          <CvPreview cv={{ ...cv, skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean) }} />
        </div>
      </div>
    </>
  )
}

function Entries({ title, items }: { title: string; items: CvEntry[] }) {
  const shown = items.filter((e) => e.title || e.place || e.details)
  if (shown.length === 0) return null
  return (
    <section>
      <h2>{title}</h2>
      {shown.map((e, i) => (
        <div key={i} className="cv-item">
          <p><strong>{e.title}</strong>{e.place ? `, ${e.place}` : ''}{e.dates ? ` (${e.dates})` : ''}</p>
          {e.details && <p>{e.details}</p>}
        </div>
      ))}
    </section>
  )
}

// One column, plain headings and lists, black text on white: what applicant-tracking systems read best.
export function CvPreview({ cv }: { cv: CvDoc }) {
  const contact = [cv.email, cv.phone, cv.location, cv.github, cv.linkedin].filter(Boolean)
  const projects = cv.projects.filter((p) => p.include)
  return (
    <article aria-label="CV preview" className="cv-sheet rounded-lg border border-line bg-white p-6 text-sm leading-6 text-black print:border-0 print:p-0">
      <h1 className="text-2xl font-bold">{cv.name}</h1>
      {contact.length > 0 && <p>{contact.join(' | ')}</p>}
      {cv.summary && <section><h2>Professional summary</h2><p>{cv.summary}</p></section>}
      {cv.skills.length > 0 && <section><h2>Skills</h2><p>{cv.skills.join(', ')}</p></section>}
      {projects.length > 0 && (
        <section>
          <h2>Projects</h2>
          {projects.map((p) => (
            <div key={p.id} className="cv-item">
              <p><strong>{p.title}</strong> (practice project)</p>
              {p.bullets.length > 0 && <ul>{p.bullets.map((b) => <li key={b}>{b}</li>)}</ul>}
            </div>
          ))}
        </section>
      )}
      {cv.certificates.length > 0 && <section><h2>Certificates</h2><ul>{cv.certificates.map((c) => <li key={c}>{c}</li>)}</ul></section>}
      <Entries title="Education" items={cv.education} />
      <Entries title="Experience" items={cv.experience} />
      <Entries title="Volunteering" items={cv.volunteering} />
    </article>
  )
}
