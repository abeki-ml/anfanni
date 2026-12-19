// The admin area. The server decides who may enter (role = admin in the database); this page only shows the tools.

import { useEffect, useState } from 'react'
import { ExternalLink as ExternalIcon, FileSearch, ShieldAlert } from 'lucide-react'
import {
  Badge, Button, ButtonLink, Card, CheckboxField, EmptyState, ErrorState, LoadingState, Notice, PageHeader, Segmented, TextAreaField, TextField,
} from '../components/ui'
import { ApprovalsPanel, BriefsPanel, CoursePanel } from '../components/AdminCourse'
import { MentorsPanel, OverviewPanel, ReviewsPanel, UsersPanel, VideosPanel, WhatsappPanel } from '../components/AdminPanels'
import { OpportunityEditor } from '../components/OpportunityEditor'
import { blankForm, formFromDraft, formFromOpportunity, type FormState } from '../lib/opportunityForm'
import {
  adminCreateOpportunity, adminExtract, adminOpportunities, adminOpportunityAction, adminSaveOpportunity, checkAdmin,
  type AdminOpportunity, type Draft,
} from '../lib/api'
import { TYPE_LABELS, formatChecked, formatDay } from '../lib/format'
import { useLoad } from '../lib/useLoad'

type Tab = 'overview' | 'items' | 'link' | 'mentors' | 'reviews' | 'users' | 'videos' | 'whatsapp' | 'course' | 'briefs' | 'approvals'
const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'items', label: 'Opportunities and events' },
  { value: 'link', label: 'Add from a link' },
  { value: 'mentors', label: 'Mentors' },
  { value: 'reviews', label: 'Project reviews' },
  { value: 'users', label: 'Learners' },
  { value: 'videos', label: 'Lesson videos' },
  { value: 'course', label: 'Course videos' },
  { value: 'briefs', label: 'Project briefs' },
  { value: 'approvals', label: 'Capstones and certificates' },
  { value: 'whatsapp', label: 'WhatsApp' },
]

// What to call an item that is not public: a draft (verification on), or closed / past (always hidden).
function closedLabel(item: AdminOpportunity): string {
  if (item.status === 'closed' || item.status === 'past') return 'Hidden: closed or past'
  return 'Draft, not public'
}

function errorText(problem: unknown): string {
  return problem instanceof Error ? problem.message : 'Something went wrong.'
}

/* ---------- one row in the list ---------- */

function ItemRow({ item, onEdit, onChanged }: { item: AdminOpportunity; onEdit: () => void; onChanged: () => void }) {
  const [panel, setPanel] = useState<'publish' | 'recheck' | null>(null)
  const [ticked, setTicked] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<string | null>(null)

  async function run(action: 'publish' | 'unpublish' | 'recheck' | 'close' | 'duplicate', label: string) {
    setBusy(label)
    setError(null)
    try {
      const saved = await adminOpportunityAction(item.id, action, ticked)
      setPanel(null)
      setTicked(false)
      if (action === 'publish' && saved.alerts) {
        const a = saved.alerts
        setOutcome(
          a.error ??
            `Published. ${a.matched} learner${a.matched === 1 ? '' : 's'} match; ${a.alerts} alert${a.alerts === 1 ? '' : 's'}: ${a.sent} sent, ${a.queued} waiting in the queue, ${a.failed} failed.`,
        )
      }
      onChanged()
    } catch (problem) {
      setError(errorText(problem))
    } finally {
      setBusy(null)
    }
  }

  const when = item.type === 'event' ? (item.event_start ? formatDay(item.event_start.slice(0, 10)) : 'No date') : item.deadline ? formatDay(item.deadline) : (item.deadline_note ?? 'No deadline')
  const closed = item.status === 'closed' || item.status === 'past'

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        {item.published ? <Badge variant={item.is_verified ? 'verified' : 'success'}>{item.is_verified ? 'Public · verified' : 'Public'}</Badge> : <Badge variant="warning">{closedLabel(item)}</Badge>}
        {item.published && !item.is_verified && !item.require_verification && <Badge variant="watch">Not verified</Badge>}
        {item.image_url && <Badge>Flyer</Badge>}
        {item.needs_recheck && <Badge variant="closing">Re-check due</Badge>}
        {closed && <Badge variant="watch">{item.status === 'past' ? 'Past' : 'Closed'}</Badge>}
      </div>
      <div>
        <p className="font-semibold">{item.title}</p>
        <p className="text-sm text-muted">
          {[item.organisation, TYPE_LABELS[item.type], when, item.last_checked_at ? `checked ${formatChecked(item.last_checked_at)}` : 'never checked'].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onEdit}>Edit</Button>
        {!item.is_verified && !closed && <Button size="sm" variant={item.require_verification ? 'primary' : 'secondary'} onClick={() => setPanel(panel === 'publish' ? null : 'publish')}>{item.require_verification ? 'Publish…' : 'Mark as verified…'}</Button>}
        {item.is_verified && <Button size="sm" variant="secondary" onClick={() => setPanel(panel === 'recheck' ? null : 'recheck')}>Mark re-checked…</Button>}
        {item.is_verified && <Button size="sm" variant="secondary" loading={busy === 'unpublish'} onClick={() => run('unpublish', 'unpublish')}>{item.require_verification ? 'Unpublish' : 'Remove “verified”'}</Button>}
        {!closed && <Button size="sm" variant="secondary" loading={busy === 'close'} onClick={() => run('close', 'close')}>{item.type === 'event' ? 'Mark past' : 'Close'}</Button>}
        <Button size="sm" variant="ghost" loading={busy === 'duplicate'} onClick={() => run('duplicate', 'duplicate')}>Copy as next edition</Button>
      </div>
      {panel && (
        <div className="flex flex-col gap-3 rounded-lg border border-line bg-background p-4">
          <p className="text-sm">
            {panel === 'publish' ? 'Learners will see this as Verified.' : 'This resets the 30-day re-check reminder.'} Open the official page and compare every date and rule first.
          </p>
          {item.source_url ? (
            <a href={item.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1.5 text-sm text-brand underline underline-offset-2">
              Open the official source <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
            </a>
          ) : (
            <Notice tone="warning">There is no source link yet. Edit the item and add it before publishing.</Notice>
          )}
          <CheckboxField label="I checked the official source and the details are correct" checked={ticked} onChange={(e) => setTicked(e.target.checked)} />
          <div>
            <Button size="sm" disabled={!ticked} loading={busy === panel} onClick={() => run(panel, panel)}>
              {panel === 'publish' ? 'Publish' : 'Save re-check'}
            </Button>
          </div>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {outcome && <Notice tone="success">{outcome}</Notice>}
    </li>
  )
}

/* ---------- the list tab ---------- */

type Editing = { kind: 'new' } | { kind: 'draft'; draft: Draft } | { kind: 'edit'; item: AdminOpportunity }

function ItemsTab({ startWith }: { startWith: Editing | null }) {
  const page = useLoad(adminOpportunities, [])
  const [editing, setEditing] = useState<Editing | null>(startWith)
  const [filter, setFilter] = useState<'all' | 'draft' | 'public' | 'recheck'>('all')

  if (page.status === 'loading') return <LoadingState label="Loading…" />
  if (page.status === 'error') return <ErrorState message={page.message} onRetry={page.retry} />

  if (editing) {
    const initial: FormState = editing.kind === 'edit' ? formFromOpportunity(editing.item) : editing.kind === 'draft' ? formFromDraft(editing.draft) : blankForm
    return (
      <OpportunityEditor
        initial={initial}
        existingRules={editing.kind === 'edit' ? editing.item.eligibility_rules : null}
        existing={editing.kind === 'edit' ? editing.item : undefined}
        draft={editing.kind === 'draft' ? editing.draft : undefined}
        heading={editing.kind === 'edit' ? 'Edit opportunity' : editing.kind === 'draft' ? 'Check the AI draft' : 'New opportunity'}
        onCancel={() => {
          setEditing(null)
          page.reload() // a flyer may have been changed
        }}
        onSave={async (payload) => {
          if (editing.kind === 'edit') await adminSaveOpportunity(editing.item.id, payload)
          else await adminCreateOpportunity(payload)
          setEditing(null)
          page.reload()
        }}
      />
    )
  }

  const all = page.data
  const shown = all.filter((i) => (filter === 'draft' ? !i.published : filter === 'public' ? i.published : filter === 'recheck' ? i.needs_recheck : true))
  const drafts = all.filter((i) => !i.published).length
  const strict = all.length === 0 || all[0].require_verification
  const stale = all.filter((i) => i.needs_recheck).length

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Show"
          options={[
            { value: 'all', label: `All (${all.length})` },
            { value: 'draft', label: `Drafts (${drafts})` },
            { value: 'public', label: `Public (${all.length - drafts})` },
            { value: 'recheck', label: `Re-check (${stale})` },
          ]}
          value={filter}
          onChange={setFilter}
        />
        <Button onClick={() => setEditing({ kind: 'new' })}>New opportunity</Button>
      </div>
      {!strict && <Notice tone="info">Verification is switched off (REQUIRE_VERIFICATION=false in backend/.env): every open item is public at once, and a new item is public as soon as you save it. “Mark as verified” still works for items you checked yourself, and adds a Verified badge.</Notice>}
      {strict && drafts > 0 && <Notice tone="info">{drafts} item{drafts === 1 ? ' is' : 's are'} not public yet. Open each official source, compare the details, then publish.</Notice>}
      {shown.length === 0 ? (
        <EmptyState title="Nothing here" message={all.length === 0 ? 'The list is empty. Run “python -m app.seed” in the backend folder to load the researched list as drafts, or add one yourself.' : 'No items match this filter.'} />
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((item) => (
            <ItemRow key={item.id} item={item} onEdit={() => setEditing({ kind: 'edit', item })} onChanged={page.reload} />
          ))}
        </ul>
      )}
    </div>
  )
}

/* ---------- "Add from a link" ---------- */

function LinkTab({ onDraft }: { onDraft: (draft: Draft) => void }) {
  const [mode, setMode] = useState<'url' | 'text'>('url')
  const [url, setUrl] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function draft() {
    setBusy(true)
    setError(null)
    try {
      onDraft(await adminExtract(mode === 'url' ? { url: url.trim() } : { text: text.trim() }))
    } catch (problem) {
      setError(errorText(problem))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex max-w-2xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">Draft from an official page</h2>
        <p className="text-sm text-muted">The AI reads the page and fills in a form. It saves nothing and publishes nothing. You check every field before you save.</p>
      </div>
      <Segmented label="Source" options={[{ value: 'url', label: 'Paste a link' }, { value: 'text', label: 'Paste the page text' }]} value={mode} onChange={setMode} />
      {mode === 'url' ? (
        <TextField label="Page link" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" hint="Only trusted websites work. If a site is refused, paste its text instead." />
      ) : (
        <TextAreaField label="Page text" value={text} onChange={(e) => setText(e.target.value)} className="[&_textarea]:min-h-48" hint="Copy the announcement text from the official page. Phone numbers and emails are removed before the AI sees it." />
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div>
        <Button onClick={draft} loading={busy} disabled={mode === 'url' ? !url.trim() : text.trim().length < 40}>
          <FileSearch aria-hidden="true" className="h-4 w-4" /> Draft with AI
        </Button>
      </div>
    </Card>
  )
}

/* ---------- the page ---------- */

function AdminTools() {
  const [tab, setTab] = useState<Tab>('overview')
  const [pending, setPending] = useState<{ editing: Editing; id: number } | null>(null)

  return (
    <div className="flex flex-col gap-6">
      <Segmented
        label="Admin tools"
        options={TABS}
        value={tab}
        onChange={(value) => {
          setPending(null) // leaving a draft behind means it is gone; nothing was saved
          setTab(value)
        }}
      />
      {tab === 'overview' && <OverviewPanel onGo={setTab} />}
      {tab === 'items' && <ItemsTab key={pending?.id ?? 0} startWith={pending?.editing ?? null} />}
      {tab === 'link' && (
        <LinkTab
          onDraft={(draft) => {
            setPending({ editing: { kind: 'draft', draft }, id: Date.now() })
            setTab('items')
          }}
        />
      )}
      {tab === 'mentors' && <MentorsPanel />}
      {tab === 'reviews' && <ReviewsPanel />}
      {tab === 'users' && <UsersPanel />}
      {tab === 'videos' && <VideosPanel />}
      {tab === 'course' && <CoursePanel />}
      {tab === 'briefs' && <BriefsPanel />}
      {tab === 'approvals' && <ApprovalsPanel />}
      {tab === 'whatsapp' && <WhatsappPanel />}
    </div>
  )
}

type State = { kind: 'loading' } | { kind: 'allowed' } | { kind: 'denied' } | { kind: 'error'; message: string }

export default function Admin() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    checkAdmin()
      .then((allowed) => {
        if (!cancelled) setState({ kind: allowed ? 'allowed' : 'denied' })
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ kind: 'error', message: errorText(error) })
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  return (
    <>
      <PageHeader title="Admin" subtitle={state.kind === 'allowed' ? 'Check sources, publish opportunities and support learners.' : undefined} />
      {state.kind === 'loading' && <LoadingState label="Checking your access…" />}
      {state.kind === 'error' && (
        <ErrorState
          message={state.message}
          onRetry={() => {
            setState({ kind: 'loading' })
            setAttempt((count) => count + 1)
          }}
        />
      )}
      {state.kind === 'denied' && (
        <EmptyState
          icon={ShieldAlert}
          title="Not allowed"
          message="This area is only for the Àǹfààní admin."
          action={<ButtonLink to="/dashboard">Back to the dashboard</ButtonLink>}
        />
      )}
      {state.kind === 'allowed' && <AdminTools />}
    </>
  )
}
