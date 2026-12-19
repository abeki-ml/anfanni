// The admin form for one opportunity or event. Used for "new", "edit" and for the AI draft from a link.
// Nothing here makes anything public: saving makes a DRAFT, and publishing is a separate, deliberate step.

import { useState, type FormEvent } from 'react'
import { Badge, Button, Card, Notice, SelectField, Table, TextAreaField, TextField } from './ui'
import { FlyerAdmin } from './FlyerAdmin'
import type { AdminOpportunity, Draft, EligibilityRules, OpportunityForm } from '../lib/api'
import { COST_LABELS, MODE_LABELS, SCOPE_LABELS, SOURCE_LABELS, TYPE_LABELS } from '../lib/format'
import { toPayload, type FormState } from '../lib/opportunityForm'

const options = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ))

export function OpportunityEditor({
  initial, existingRules = null, heading, draft, existing, onSave, onCancel,
}: {
  initial: FormState
  existingRules?: EligibilityRules | null
  heading: string
  draft?: Draft
  existing?: AdminOpportunity // set when editing a saved item: shows the flyer controls
  onSave: (payload: OpportunityForm) => Promise<void>
  onCancel: () => void
}) {
  const [s, setS] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (name: keyof FormState) => (e: { target: { value: string } }) => setS((old) => ({ ...old, [name]: e.target.value }))
  const isEvent = s.type === 'event'

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave(toPayload(s, existingRules))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-8" noValidate>
      <h2 className="text-xl font-semibold">{heading}</h2>
      {existing && <FlyerAdmin item={existing} />}

      {draft && (
        <div className="flex flex-col gap-4">
          <Notice tone={draft.warnings.length ? 'warning' : 'info'}>
            <p className="font-medium">AI draft. Nothing is saved yet.</p>
            <p>Read every field against the source page before you save. The AI can be wrong.</p>
            {draft.warnings.length > 0 && (
              <ul className="mt-2 list-disc pl-5">
                {draft.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </Notice>
          {Object.keys(draft.evidence).length > 0 && (
            <Table>
              <thead>
                <tr><th>Field</th><th>Sentence the AI quoted</th><th>On the page?</th></tr>
              </thead>
              <tbody>
                {Object.entries(draft.evidence).map(([field, e]) => (
                  <tr key={field}>
                    <td className="font-medium">{field}</td>
                    <td className="text-muted">{e.quote ?? 'No quote given'}</td>
                    <td>{e.found ? <Badge variant="success">Found</Badge> : <Badge variant="closing">Not found</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}

      <Card className="grid gap-4 md:grid-cols-2">
        <TextField label="Title" value={s.title} onChange={set('title')} required className="md:col-span-2" />
        <TextField label="Organisation" value={s.organisation} onChange={set('organisation')} />
        <SelectField label="Type" value={s.type} onChange={set('type')}>{options(TYPE_LABELS)}</SelectField>
        <SelectField label="Status" value={s.status} onChange={set('status')} hint="'Watch' means the next round or date is not announced.">
          <option value="open">Open</option><option value="upcoming">Upcoming</option><option value="watch">Watch for next round</option>
          <option value="happening_now">Happening now</option><option value="closed">Closed</option><option value="past">Past</option>
        </SelectField>
        <SelectField label="Open to" value={s.location_scope} onChange={set('location_scope')}>
          <option value="">Not stated</option>{options(SCOPE_LABELS)}
        </SelectField>
        <TextAreaField label="Short description" value={s.description} onChange={set('description')} className="md:col-span-2" />
        <TextAreaField label="Who can apply" value={s.eligibility_text} onChange={set('eligibility_text')} hint="Copy what the source says. Leave empty if it does not say." className="md:col-span-2" />
        <TextAreaField label="What you get" value={s.benefits} onChange={set('benefits')} className="md:col-span-2" />
      </Card>

      {isEvent ? (
        <Card className="grid gap-4 md:grid-cols-2">
          <h3 className="text-base font-semibold md:col-span-2">Event details</h3>
          <TextField label="Start date" type="date" value={s.start_date} onChange={set('start_date')} />
          <TextField label="Start time (Nigerian time)" type="time" value={s.start_time} onChange={set('start_time')} hint="Leave empty if the organiser has not announced a time. Only the date will be shown." />
          <TextField label="End date" type="date" value={s.end_date} onChange={set('end_date')} />
          <TextField label="End time" type="time" value={s.end_time} onChange={set('end_time')} />
          <TextField label="Venue" value={s.venue} onChange={set('venue')} />
          <TextField label="City" value={s.city} onChange={set('city')} />
          <SelectField label="Format" value={s.mode} onChange={set('mode')}><option value="">Not stated</option>{options(MODE_LABELS)}</SelectField>
          <SelectField label="Cost" value={s.cost} onChange={set('cost')}><option value="">Not stated</option>{options(COST_LABELS)}</SelectField>
          <TextField label="Price note" value={s.price_note} onChange={set('price_note')} className="md:col-span-2" />
          <SelectField label="Kind of event" value={s.event_type} onChange={set('event_type')}>
            <option value="">Not stated</option>
            {['conference', 'meetup', 'hackathon', 'workshop', 'demo_day', 'summit', 'community_session'].map((v) => (
              <option key={v} value={v}>{v.replace('_', ' ')}</option>
            ))}
          </SelectField>
          <TextField label="Organiser community" value={s.organiser_community} onChange={set('organiser_community')} />
          <TextField label="Registration link" type="url" value={s.registration_url} onChange={set('registration_url')} className="md:col-span-2" />
          <TextField label="Recurrence note" value={s.recurrence_note} onChange={set('recurrence_note')} hint="For example: Held every year, usually in November." className="md:col-span-2" />
          <TextField label="Topics" value={s.topics} onChange={set('topics')} hint="Comma separated, e.g. ai, data, web" className="md:col-span-2" />
        </Card>
      ) : (
        <Card className="grid gap-4 md:grid-cols-2">
          <h3 className="text-base font-semibold md:col-span-2">Deadline and links</h3>
          <TextField label="Deadline" type="date" value={s.deadline} onChange={set('deadline')} />
          <TextField label="Deadline note" value={s.deadline_note} onChange={set('deadline_note')} hint="For example: No deadline announced." />
          <TextField label="Application link" type="url" value={s.application_url} onChange={set('application_url')} className="md:col-span-2" />
          <TextField label="Recurrence note" value={s.recurrence_note} onChange={set('recurrence_note')} className="md:col-span-2" />
          <TextField label="Topics" value={s.topics} onChange={set('topics')} hint="Comma separated" className="md:col-span-2" />
        </Card>
      )}

      <Card className="grid gap-4 md:grid-cols-2">
        <h3 className="text-base font-semibold md:col-span-2">Official source</h3>
        <TextField label="Source link" type="url" value={s.source_url} onChange={set('source_url')} className="md:col-span-2" hint="The official page you checked. Required to publish." />
        <SelectField label="Source type" value={s.source_type} onChange={set('source_type')}><option value="">Not stated</option>{options(SOURCE_LABELS)}</SelectField>
      </Card>

      {!isEvent && (
        <Card className="grid gap-4 md:grid-cols-2">
          <h3 className="text-base font-semibold md:col-span-2">Matching rules</h3>
          <p className="text-sm text-muted md:col-span-2">Used to calculate each learner&apos;s match. Fill in only what the source states. Skills are comma separated.</p>
          <TextField label="Minimum age" inputMode="numeric" value={s.min_age} onChange={set('min_age')} />
          <TextField label="Maximum age" inputMode="numeric" value={s.max_age} onChange={set('max_age')} />
          <TextField label="Skills needed" value={s.required_skills} onChange={set('required_skills')} className="md:col-span-2" />
          <TextField label="Skills that are a must" value={s.mandatory_skills} onChange={set('mandatory_skills')} hint="A learner without these is not matched at all." className="md:col-span-2" />
          <TextField label="Any one of these skills" value={s.any_of_skills} onChange={set('any_of_skills')} className="md:col-span-2" />
          <TextField label="Goals it suits" value={s.goal_tags} onChange={set('goal_tags')} hint="For example: business, job, learn" className="md:col-span-2" />
        </Card>
      )}

      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={busy}>Save as draft</Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </form>
  )
}
