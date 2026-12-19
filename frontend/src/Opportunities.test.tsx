// Phase 7 tests: the public Opportunities Hub and the admin publish rule (nothing goes public without the tick).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { admin, loggedInAs, renderApp } from './test-utils'
import { formatDay, formatEventWhen, watParts } from './lib/format'
import { blankForm, toPayload } from './lib/opportunityForm'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const base = {
  organisation: 'Outreachy', event_type: null, location_scope: 'remote_global', deadline: null, deadline_note: null, closing_soon: false,
  event_start: null, event_end: null, time_known: false, venue: null, city: null, mode: null, cost: null, price_note: null, recurrence_note: null,
  topics: [], source_url: 'https://www.outreachy.org', source_type: 'official', last_checked_at: '2026-12-10T10:00:00Z', verified: true, description: null,
  source_name: 'Outreachy', official_url: 'https://www.outreachy.org/apply', official_label: 'Apply on official site',
  image_thumb_url: null, image_url: null, image_credit: null,
}
const grant = { ...base, id: 'g1', title: 'Tony Elumelu Entrepreneurship Programme', type: 'grant', status: 'open', deadline: '2027-03-30', closing_soon: true }
const watchOne = { ...base, id: 'w1', title: 'Deep Learning Indaba', type: 'event', status: 'watch', recurrence_note: 'Held every year. Date not yet announced.' }
const summit = {
  ...base, id: 'e1', title: 'Kwara AI Summit 2.0', type: 'event', status: 'upcoming', event_start: '2026-12-17T23:00:00+00:00', event_end: '2026-12-19T22:59:00+00:00',
  time_known: false, venue: 'Ilorin', city: 'Ilorin', mode: 'in_person', cost: 'free',
}

let answers: Record<string, unknown>
let calls: { path: string; method: string; body: unknown }[]

beforeEach(() => {
  calls = []
  answers = { '/api/config': { require_verification: true, demo_enabled: true }, '/api/opportunities': [grant], '/api/events': { dated: [summit], watch: [watchOne] }, '/api/communities': [{ name: 'GDG Ilorin', focus: 'DevFest', url: 'https://gdg.community.dev/gdg-ilorin' }] }
  window.scrollTo = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
      if (path === '/api/admin/check') return new Response('{"ok":true}', { status: 200 })
      if (path in answers) return new Response(JSON.stringify(answers[path]), { status: 200 })
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('opportunities list', () => {
  it('shows a verified opportunity with its deadline, closing-soon flag and check date', async () => {
    renderApp('/opportunities')
    expect(await screen.findByRole('link', { name: /tony elumelu/i })).toBeTruthy()
    expect(screen.getByText('Verified')).toBeTruthy()
    expect(screen.getByText('Closing soon')).toBeTruthy()
    expect(screen.getByText('Deadline: 30 Mar 2027')).toBeTruthy()
    expect(screen.getByText(/checked against the source on 10 dec 2026/i)).toBeTruthy()
  })

  it('shows an honest empty state when nothing is verified yet', async () => {
    answers['/api/opportunities'] = []
    renderApp('/opportunities')
    expect(await screen.findByText(/no verified opportunities yet/i)).toBeTruthy()
    expect(screen.getByText(/only list an opportunity after a person has checked/i)).toBeTruthy()
  })

  it('filters by search without asking the server again', async () => {
    renderApp('/opportunities')
    await screen.findByRole('link', { name: /tony elumelu/i })
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'zzz' } })
    expect(await screen.findByText(/nothing matches those filters/i)).toBeTruthy()
  })

  it('shows an error with a retry button when the server is down', async () => {
    answers = {}
    renderApp('/opportunities')
    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy()
  })
})

describe('events', () => {
  it('shows dated events with the date only (no invented time), a calendar link, and "watch" events apart', async () => {
    renderApp('/opportunities?tab=events')
    expect(await screen.findByRole('link', { name: /kwara ai summit/i })).toBeTruthy()
    expect(screen.getByText(/fri, 18 dec 2026 to sat, 19 dec 2026/i)).toBeTruthy()
    expect(screen.queryByText(/\d\d:\d\d/)).toBeNull()
    const calendar = screen.getByRole('link', { name: /add to calendar/i })
    expect(calendar.getAttribute('href')).toContain('/api/events/e1/calendar.ics')
    expect(screen.getByText('Watch for the next date')).toBeTruthy()
    expect(screen.getAllByText('Watch for next round').length).toBe(1)
    expect(screen.getByText('GDG Ilorin')).toBeTruthy()
  })

  it('asks the server for the chosen time filter', async () => {
    renderApp('/opportunities?tab=events')
    await screen.findByRole('link', { name: /kwara ai summit/i })
    fireEvent.click(screen.getByRole('button', { name: 'This week' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/events?when=week')).toBe(true))
  })
})

describe('opportunity page', () => {
  it('says "not available" for something unverified or closed (the server answers 404)', async () => {
    renderApp('/opportunities/nope')
    expect(await screen.findByText(/this opportunity is not available/i)).toBeTruthy()
  })
})

describe('admin publishing', () => {
  const draft = {
    ...grant, id: 'd1', published: false, require_verification: true, is_verified: false, verified_by: null, eligibility_rules: null, needs_recheck: false, verified: false, eligibility_text: null, benefits: null,
    application_url: null, registration_url: null, organiser_community: null,
  }

  it('keeps Publish disabled until the admin ticks that they checked the official source', async () => {
    answers['/api/admin/opportunities'] = [draft]
    answers['/api/admin/opportunities/d1/publish'] = { ...draft, is_verified: true }
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: /opportunities and events/i }))
    expect(await screen.findByText(/draft, not public/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /publish…/i }))
    const confirm = screen.getByRole('button', { name: /^publish$/i })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByLabelText(/i checked the official source/i))
    expect(confirm.hasAttribute('disabled')).toBe(false)
    fireEvent.click(confirm)
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/publish'))?.body).toEqual({ checked_official_source: true }))
  })

  it('opens the form from the "New opportunity" button', async () => {
    answers['/api/admin/opportunities'] = []
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: /opportunities and events/i }))
    fireEvent.click(await screen.findByRole('button', { name: /new opportunity/i }))
    expect(await screen.findByLabelText('Title')).toBeTruthy()
    expect(screen.getByRole('button', { name: /save as draft/i })).toBeTruthy()
  })
})

describe('helpers', () => {
  it('formats dates in Nigerian time without shifting calendar days', () => {
    expect(formatDay('2027-03-30')).toBe('30 Mar 2027')
    expect(formatEventWhen('2026-12-17T23:00:00+00:00', null, false)).toBe('Fri, 18 Dec 2026')
    expect(formatEventWhen('2026-12-18T08:00:00+00:00', null, true)).toBe('Fri, 18 Dec 2026, 09:00')
  })

  it('turns a stored moment back into form fields (date only when no time was announced)', () => {
    expect(watParts('2026-12-17T23:00:00+00:00', false)).toEqual({ date: '2026-12-18', time: '' })
    expect(watParts('2026-12-18T08:30:00+00:00', true)).toEqual({ date: '2026-12-18', time: '09:30' })
  })

  it('builds the server payload: empty boxes become null, event dates use +01:00, rules only for non-events', () => {
    const event = toPayload({ ...blankForm, title: 'Meetup', type: 'event', start_date: '2027-01-10', description: ' ' }, null)
    expect(event.event_start).toBe('2027-01-10T00:00:00+01:00')
    expect(event.description).toBeNull()
    expect(event.deadline).toBeNull()
    const grantPayload = toPayload({ ...blankForm, title: 'Grant', max_age: '35', required_skills: 'Python, SQL ' }, { location: ['kwara'] })
    expect(grantPayload.eligibility_rules).toEqual({ location: ['kwara'], max_age: 35, required_skills: ['python', 'sql'] })
    expect(toPayload({ ...blankForm, title: 'Grant' }, null).eligibility_rules).toBeNull()
  })
})
