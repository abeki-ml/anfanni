// The Opportunities Hub: opportunities and tech events (AGENT_BRIEF.md Sections 7.7 and 7.7a).
// Every item shows where it comes from and its official link, plus the official flyer when we have one. With verification
// switched on (REQUIRE_VERIFICATION) only items a person checked appear; with it off (the MVP) every open item appears and the
// page says plainly that the details are not manually verified. A "Verified" badge appears only on items a person really checked.

import { useState } from 'react'
import { MatchCard } from '../components/MatchCard'
import { Link, useParams, useSearchParams } from 'react-router'
import { ArrowLeft, CalendarPlus, ExternalLink as ExternalIcon, MapPin, SearchX } from 'lucide-react'
import { FlyerDetail, FlyerPlaceholder, FlyerThumb } from '../components/Flyer'
import {
  Badge, ButtonLink, Card, CheckboxField, EmptyState, ErrorState, ExternalLink, LoadingState, Notice, PageHeader, SelectField, Section, Segmented, TextField,
} from '../components/ui'
import { calendarUrl, getCommunities, getEvents, getOpportunities, getOpportunity, type OpportunityCard } from '../lib/api'
import {
  COST_LABELS, EVENT_TOPICS, MODE_LABELS, SCOPE_LABELS, SOURCE_LABELS, TYPE_LABELS, formatChecked, formatDay, formatEventWhen, titleCase,
} from '../lib/format'
import { useLoad } from '../lib/useLoad'
import { useRequireVerification } from '../lib/config'
import { useTextOnly } from '../lib/textOnly'
import { CACHE } from '../lib/prefetch'

/* ---------- small pieces used by both lists ---------- */

function StatusBadges({ item }: { item: OpportunityCard }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {item.verified && <Badge variant="verified">Verified</Badge>}
      {item.closing_soon && <Badge variant="closing">Closing soon</Badge>}
      {item.status === 'watch' && <Badge variant="watch">Watch for next round</Badge>}
      {item.status === 'happening_now' && <Badge variant="success">Happening now</Badge>}
    </div>
  )
}

function deadlineLine(item: OpportunityCard): string {
  if (item.status === 'watch') return item.recurrence_note ?? item.deadline_note ?? 'No date announced yet.'
  if (item.deadline) return `Deadline: ${formatDay(item.deadline)}`
  return item.deadline_note ?? 'No deadline announced.'
}

// "Source: <name>" and the official link on every card. A checked date is shown only for items a person really checked.
function SourceLine({ item }: { item: OpportunityCard }) {
  const checked = item.verified ? formatChecked(item.last_checked_at) : null
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted">
        {item.source_name ? `Source: ${item.source_name}` : 'Source: official page'}
        {checked ? ` · checked against the source on ${checked}` : ''}
      </p>
      {item.official_url && (
        <div>
          <ExternalLink href={item.official_url} size="sm">
            {item.official_label} <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
          </ExternalLink>
        </div>
      )}
    </div>
  )
}

function OpportunityRow({ item }: { item: OpportunityCard }) {
  const meta = [item.organisation, TYPE_LABELS[item.type], item.location_scope ? SCOPE_LABELS[item.location_scope] : null].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
      <FlyerThumb item={item} />
      <StatusBadges item={item} />
      <h3 className="text-base font-semibold">
        <Link to={`/opportunities/${item.id}`} className="underline-offset-2 hover:underline">
          {item.title}
        </Link>
      </h3>
      <p className="text-sm text-muted">{meta}</p>
      <p className="text-sm">{deadlineLine(item)}</p>
      <SourceLine item={item} />
    </li>
  )
}

function EventRow({ item }: { item: OpportunityCard }) {
  const place = [item.venue, item.city].filter(Boolean).join(', ')
  const facts = [item.mode ? MODE_LABELS[item.mode] : null, item.cost ? COST_LABELS[item.cost] : null].filter(Boolean).join(' · ')
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4">
      <FlyerThumb item={item} />
      <StatusBadges item={item} />
      <h3 className="text-base font-semibold">
        <Link to={`/opportunities/${item.id}`} className="underline-offset-2 hover:underline">
          {item.title}
        </Link>
      </h3>
      {item.event_start ? (
        <p className="text-sm font-medium">{formatEventWhen(item.event_start, item.event_end, item.time_known)}</p>
      ) : (
        <p className="text-sm text-muted">{item.recurrence_note ?? 'Date not announced yet.'}</p>
      )}
      {place && (
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <MapPin aria-hidden="true" className="h-4 w-4 shrink-0" /> {place}
        </p>
      )}
      {facts && <p className="text-sm text-muted">{facts}</p>}
      <SourceLine item={item} />
      {item.event_start && (
        <div className="mt-1">
          <ExternalLink href={calendarUrl(item.id)} size="sm" download>
            <CalendarPlus aria-hidden="true" className="h-4 w-4" /> Add to calendar
          </ExternalLink>
        </div>
      )}
    </li>
  )
}

/* ---------- the two tabs ---------- */

function OpportunitiesTab() {
  const strict = useRequireVerification()
  const [type, setType] = useState('')
  const [scope, setScope] = useState('')
  const [search, setSearch] = useState('')
  const page = useLoad(() => getOpportunities({ type: type || undefined, scope: scope || undefined }), [type, scope], { cache: CACHE.opportunities })

  const needle = search.trim().toLowerCase()
  const items = page.status === 'ready' ? page.data.filter((o) => !needle || `${o.title} ${o.organisation ?? ''}`.toLowerCase().includes(needle)) : []
  const filtered = Boolean(type || scope || needle)

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          {Object.entries(TYPE_LABELS)
            .filter(([value]) => value !== 'event')
            .map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
        </SelectField>
        <SelectField label="Where" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">Anywhere</option>
          {Object.entries(SCOPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField label="Search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Title or organisation" />
      </div>

      {page.status === 'loading' && <LoadingState label="Loading opportunities…" variant="list" />}
      {page.status === 'error' && <ErrorState message={page.message} onRetry={page.retry} />}
      {page.status === 'ready' &&
        (items.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={filtered ? 'Nothing matches those filters' : strict ? 'No verified opportunities yet' : 'No open opportunities right now'}
            message={
              filtered
                ? 'Try a different type or place, or clear the search.'
                : strict
                  ? 'We only list an opportunity after a person has checked its official source. Check back soon, or ask the Career Guide what to prepare in the meantime.'
                  : 'Closed opportunities are hidden automatically. Check back soon, or ask the AI Guide what to prepare in the meantime.'
            }
            action={filtered ? undefined : <ButtonLink to="/guide" variant="secondary">Ask the Career Guide</ButtonLink>}
          />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {items.map((item) => (
              <OpportunityRow key={item.id} item={item} />
            ))}
          </ul>
        ))}
    </div>
  )
}

const WHEN_OPTIONS = [
  { value: '', label: 'Any time' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'later', label: 'Later' },
]

function EventsTab() {
  const strict = useRequireVerification()
  const [when, setWhen] = useState('')
  const [topic, setTopic] = useState('')
  const [cost, setCost] = useState('')
  const [mode, setMode] = useState('')
  const page = useLoad(
    () => getEvents({ when: when || undefined, topic: topic || undefined, cost: cost || undefined, mode: mode || undefined }),
    [when, topic, cost, mode],
    { cache: CACHE.events },
  )
  const communities = useLoad(getCommunities, [], { cache: CACHE.communities })

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        <Segmented label="When" options={WHEN_OPTIONS} value={when} onChange={setWhen} />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <SelectField label="Topic" className="col-span-2 sm:col-span-1" value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">All topics</option>
            {EVENT_TOPICS.map((t) => (
              <option key={t} value={t}>
                {titleCase(t)}
              </option>
            ))}
          </SelectField>
          <SelectField label="Cost" value={cost} onChange={(e) => setCost(e.target.value)}>
            <option value="">Any</option>
            <option value="free">Free</option>
            <option value="paid">Paid</option>
          </SelectField>
          <SelectField label="Format" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">Any</option>
            {Object.entries(MODE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      {page.status === 'loading' && <LoadingState label="Loading events…" variant="list" />}
      {page.status === 'error' && <ErrorState message={page.message} onRetry={page.retry} />}
      {page.status === 'ready' && (
        <>
          {page.data.dated.length === 0 && page.data.watch.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title={when || topic || cost || mode ? 'No events match those filters' : strict ? 'No verified events yet' : 'No upcoming events right now'}
              message={strict ? "Events appear here after a person has checked the organiser's own page. Look at the communities below to follow them directly." : 'Events that have finished are hidden automatically. Look at the communities below to follow them directly.'}
            />
          ) : null}
          {page.data.dated.length > 0 && (
            <Section title="Coming up">
              <ul className="grid gap-4 md:grid-cols-2">
                {page.data.dated.map((item) => (
                  <EventRow key={item.id} item={item} />
                ))}
              </ul>
            </Section>
          )}
          {page.data.watch.length > 0 && (
            <Section title="Watch for the next date">
              <p className="-mt-2 max-w-2xl text-sm text-muted">These events happen again, but the organiser has not announced the next date.</p>
              <ul className="grid gap-4 md:grid-cols-2">
                {page.data.watch.map((item) => (
                  <EventRow key={item.id} item={item} />
                ))}
              </ul>
            </Section>
          )}
        </>
      )}

      <Section title="Tech communities in Kwara">
        {communities.status === 'ready' && (
          <ul className="grid gap-3 md:grid-cols-2">
            {communities.data.map((c) => (
              <li key={c.name} className="flex items-start gap-3 rounded-lg border border-line bg-surface p-4">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-md"><FlyerPlaceholder kind="community" /></div>
                <div className="flex min-w-0 flex-col gap-1">
                <a href={c.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-brand underline-offset-2 hover:underline">
                  {c.name} <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
                </a>
                <p className="text-sm text-muted">{c.focus}</p>
                <p className="text-xs text-muted">Source: the community&rsquo;s own page</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {communities.status === 'error' && <ErrorState message={communities.message} onRetry={communities.retry} />}
      </Section>
    </div>
  )
}

/* ---------- the page ---------- */

export function Opportunities() {
  const [params, setParams] = useSearchParams()
  const strict = useRequireVerification()
  const [lowData, setLowData] = useTextOnly()
  const tab = params.get('tab') === 'events' ? 'events' : 'opportunities'
  return (
    <>
      <PageHeader
        title="Opportunities"
        subtitle={
          strict
            ? 'Grants, programmes, internships and tech events. Each one was checked against its official source by a person.'
            : 'Grants, programmes, internships and tech events from official public pages. Every item shows its source and official link.'
        }
      />
      {!strict && (
        <Notice tone="info" className="mb-6">
          These listings come from public sources and are not manually verified. Always confirm the deadline and rules on the official site before you apply.
        </Notice>
      )}
      <div className="mb-6">
        <CheckboxField label="Low-data mode: hide pictures" checked={lowData} onChange={(e) => setLowData(e.target.checked)} />
      </div>
      <div className="mb-6">
        <Segmented
          label="Show"
          options={[
            { value: 'opportunities', label: 'Opportunities' },
            { value: 'events', label: 'Events' },
          ]}
          value={tab}
          onChange={(value) => setParams(value === 'events' ? { tab: 'events' } : {})}
        />
      </div>
      {tab === 'events' ? <EventsTab /> : <OpportunitiesTab />}
    </>
  )
}

/* ---------- one opportunity ---------- */

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="text-base">{children}</dd>
    </div>
  )
}

export function OpportunityDetail() {
  const { id = '' } = useParams()
  const page = useLoad(() => getOpportunity(id), [id], { cache: CACHE.opportunity })

  if (page.status === 'loading') return <LoadingState label="Loading…" />
  if (page.status === 'error') {
    return page.status_code === 404 || page.status_code === 422 ? (
      <EmptyState
        icon={SearchX}
        title="This opportunity is not available"
        message="It may have closed, or it is not available."
        action={<ButtonLink to="/opportunities" variant="secondary">See all opportunities</ButtonLink>}
      />
    ) : (
      <ErrorState message={page.message} onRetry={page.retry} />
    )
  }

  const o = page.data
  const isEvent = o.type === 'event'
  const applyUrl = o.official_url ?? o.application_url ?? o.registration_url
  const checked = o.verified ? formatChecked(o.last_checked_at) : null
  const place = [o.venue, o.city].filter(Boolean).join(', ')

  return (
    <>
      <PageHeader
        title={o.title}
        subtitle={[o.organisation, TYPE_LABELS[o.type]].filter(Boolean).join(' · ')}
        eyebrow={
          <Link to={isEvent ? '/opportunities?tab=events' : '/opportunities'} className="inline-flex items-center gap-1 text-brand underline-offset-2 hover:underline">
            <ArrowLeft aria-hidden="true" className="h-4 w-4" /> All {isEvent ? 'events' : 'opportunities'}
          </Link>
        }
        actions={
          <>
            {applyUrl && (
              <ExternalLink href={applyUrl} variant="primary">
                {o.official_label ?? (isEvent ? 'Register' : 'Apply on official site')} <ExternalIcon aria-hidden="true" className="h-4 w-4" />
              </ExternalLink>
            )}
            {isEvent && o.event_start && (
              <ExternalLink href={calendarUrl(o.id)} download>
                <CalendarPlus aria-hidden="true" className="h-4 w-4" /> Add to calendar
              </ExternalLink>
            )}
          </>
        }
      />
      <div className="grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-8">
          <FlyerDetail item={o} />
          <StatusBadges item={o} />
          {o.description && <p className="max-w-2xl text-base">{o.description}</p>}
          {o.eligibility_text && (
            <Section title="Who can apply">
              <p className="max-w-2xl whitespace-pre-line">{o.eligibility_text}</p>
            </Section>
          )}
          {o.benefits && (
            <Section title="What you get">
              <p className="max-w-2xl whitespace-pre-line">{o.benefits}</p>
            </Section>
          )}
          <Notice tone="info">Always confirm the dates and rules on the official page before you apply. They can change.</Notice>
        </div>

        <div className="flex h-fit flex-col gap-4">
          <MatchCard id={o.id} />
          <Card className="flex flex-col gap-4">
            <dl className="flex flex-col gap-4">
              {isEvent && o.event_start ? (
                <Fact label="When">{formatEventWhen(o.event_start, o.event_end, o.time_known)}</Fact>
              ) : isEvent ? (
                <Fact label="When">{o.recurrence_note ?? 'Date not announced yet'}</Fact>
              ) : (
                <Fact label="Deadline">{o.status === 'watch' ? (o.recurrence_note ?? o.deadline_note ?? 'Not announced') : o.deadline ? formatDay(o.deadline) : (o.deadline_note ?? 'No deadline announced')}</Fact>
              )}
              {place && <Fact label="Where">{place}</Fact>}
              {o.mode && <Fact label="Format">{MODE_LABELS[o.mode]}</Fact>}
              {o.cost && <Fact label="Cost">{o.price_note ? `${COST_LABELS[o.cost]}: ${o.price_note}` : COST_LABELS[o.cost]}</Fact>}
              {o.location_scope && <Fact label="Open to">{SCOPE_LABELS[o.location_scope]}</Fact>}
              {o.organiser_community && <Fact label="Organiser">{o.organiser_community}</Fact>}
            </dl>
            <hr className="border-line" />
            <div className="flex flex-col gap-1 text-sm">
              <p className="font-medium">{o.verified ? `Verified${checked ? ` · checked ${checked}` : ''}` : 'Not manually verified'}</p>
              {o.source_name && <p className="text-muted">Source: {o.source_name}</p>}
              {o.source_url && (
                <a href={o.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-brand underline underline-offset-2">
                  {o.source_type ? SOURCE_LABELS[o.source_type] : 'Official page'} <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </Card>
        </div>
      </div>
    </>
  )
}
