// Pure helpers for the admin opportunity form: turning a saved item or an AI draft into form text, and back into what the server wants.

import type { AdminOpportunity, Draft, EligibilityRules, OpportunityForm } from './api'
import { watParts } from './format'

export type FormState = {
  title: string; organisation: string; type: string; status: string; description: string; eligibility_text: string; benefits: string
  deadline: string; deadline_note: string; event_type: string; start_date: string; start_time: string; end_date: string; end_time: string
  venue: string; city: string; mode: string; cost: string; price_note: string; registration_url: string; organiser_community: string
  topics: string; recurrence_note: string; location_scope: string; application_url: string; source_url: string; source_type: string
  min_age: string; max_age: string; required_skills: string; mandatory_skills: string; any_of_skills: string; goal_tags: string
}

export const blankForm: FormState = {
  title: '', organisation: '', type: 'grant', status: 'watch', description: '', eligibility_text: '', benefits: '', deadline: '', deadline_note: '',
  event_type: '', start_date: '', start_time: '', end_date: '', end_time: '', venue: '', city: '', mode: '', cost: '', price_note: '',
  registration_url: '', organiser_community: '', topics: '', recurrence_note: '', location_scope: '', application_url: '', source_url: '',
  source_type: '', min_age: '', max_age: '', required_skills: '', mandatory_skills: '', any_of_skills: '', goal_tags: '',
}

const list = (text: string) => text.split(',').map((t) => t.trim()).filter(Boolean)
const orNull = (text: string) => (text.trim() ? text.trim() : null)

export function formFromOpportunity(o: AdminOpportunity): FormState {
  const start = watParts(o.event_start, o.time_known)
  const end = watParts(o.event_end, true)
  const rules = o.eligibility_rules ?? {}
  return {
    ...blankForm, title: o.title, organisation: o.organisation ?? '', type: o.type, status: o.status, description: o.description ?? '',
    eligibility_text: o.eligibility_text ?? '', benefits: o.benefits ?? '', deadline: o.deadline ?? '', deadline_note: o.deadline_note ?? '',
    event_type: o.event_type ?? '', start_date: start.date, start_time: start.time, end_date: end.date, end_time: end.date ? end.time : '',
    venue: o.venue ?? '', city: o.city ?? '', mode: o.mode ?? '', cost: o.cost ?? '', price_note: o.price_note ?? '',
    registration_url: o.registration_url ?? '', organiser_community: o.organiser_community ?? '', topics: o.topics.join(', '),
    recurrence_note: o.recurrence_note ?? '', location_scope: o.location_scope ?? '', application_url: o.application_url ?? '',
    source_url: o.source_url ?? '', source_type: o.source_type ?? '',
    min_age: rules.min_age?.toString() ?? '', max_age: rules.max_age?.toString() ?? '',
    required_skills: (rules.required_skills ?? []).join(', '), mandatory_skills: (rules.mandatory_skills ?? []).join(', '),
    any_of_skills: (rules.any_of_skills ?? []).join(', '), goal_tags: (rules.goal_tags ?? []).join(', '),
  }
}

// The AI draft fills only what the page really said. Dates come back as UTC; show them in Nigerian time.
export function formFromDraft(draft: Draft): FormState {
  const f = draft.fields
  const start = watParts(f.event_start ?? null, Boolean(f.event_start) && !String(f.event_start).includes('T23:00:00'))
  const end = watParts(f.event_end ?? null, false)
  const text = (name: string) => (f[name] ?? '') as string
  return {
    ...blankForm, title: text('title'), organisation: text('organisation'), type: text('type') || 'grant', description: text('description'),
    eligibility_text: text('eligibility_text'), benefits: text('benefits'), deadline: text('deadline'), deadline_note: text('deadline_note'),
    start_date: start.date, start_time: start.time, end_date: end.date, venue: text('venue'), city: text('city'), mode: text('mode'),
    cost: text('cost'), price_note: text('price_note'), registration_url: text('registration_url'), application_url: text('application_url'),
    source_url: draft.source_url ?? '', status: 'watch',
  }
}

export function toPayload(s: FormState, existingRules: EligibilityRules | null): OpportunityForm {
  const rules: EligibilityRules = { ...(existingRules ?? {}) }
  const numbers: [keyof EligibilityRules, string][] = [['min_age', s.min_age], ['max_age', s.max_age]]
  for (const [key, value] of numbers) {
    if (value.trim()) (rules as Record<string, unknown>)[key] = Number(value)
    else delete rules[key]
  }
  const lists: [keyof EligibilityRules, string][] = [['required_skills', s.required_skills], ['mandatory_skills', s.mandatory_skills], ['any_of_skills', s.any_of_skills], ['goal_tags', s.goal_tags]]
  for (const [key, value] of lists) {
    if (list(value).length) (rules as Record<string, unknown>)[key] = list(value).map((v) => v.toLowerCase())
    else delete rules[key]
  }
  const isEvent = s.type === 'event'
  return {
    title: s.title.trim(), organisation: orNull(s.organisation), type: s.type, status: s.status, event_type: isEvent ? orNull(s.event_type) : null,
    event_start: isEvent && s.start_date ? `${s.start_date}T${s.start_time || '00:00'}:00+01:00` : null,
    event_end: isEvent && s.end_date ? `${s.end_date}T${s.end_time || '23:59'}:00+01:00` : null,
    venue: isEvent ? orNull(s.venue) : null, city: isEvent ? orNull(s.city) : null, mode: isEvent ? orNull(s.mode) : null,
    cost: isEvent ? orNull(s.cost) : null, price_note: isEvent ? orNull(s.price_note) : null,
    registration_url: isEvent ? orNull(s.registration_url) : null, organiser_community: isEvent ? orNull(s.organiser_community) : null,
    topics: list(s.topics), recurrence_note: orNull(s.recurrence_note), description: orNull(s.description), eligibility_text: orNull(s.eligibility_text),
    eligibility_rules: Object.keys(rules).length ? rules : null, benefits: orNull(s.benefits), location_scope: orNull(s.location_scope),
    deadline: isEvent ? null : orNull(s.deadline), deadline_note: orNull(s.deadline_note), application_url: orNull(s.application_url),
    source_url: orNull(s.source_url), source_type: orNull(s.source_type),
  }
}
