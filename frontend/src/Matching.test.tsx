// Phase 8 tests: the match card is transparent, the dashboard shows best matches, and the admin WhatsApp log is honest.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { admin, learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const opportunity = {
  id: 'o1', title: 'Outreachy Internships', organisation: 'Outreachy', type: 'internship', event_type: null, status: 'open', location_scope: 'remote_global',
  deadline: '2027-03-30', deadline_note: null, closing_soon: false, event_start: null, event_end: null, time_known: false, venue: null, city: null, mode: null,
  cost: null, price_note: null, recurrence_note: null, topics: [], source_url: 'https://www.outreachy.org', source_type: 'official',
  last_checked_at: '2026-12-10T10:00:00Z', verified: true, description: 'Paid remote internships.', eligibility_text: null, benefits: null,
  application_url: null, registration_url: null, organiser_community: null,
}

const eligible = {
  eligible: true, score: 62, score_if_skills_added: 91, reasons_failed: [], matched_skills: ['python'], missing_skills: ['git', 'sql'],
  suggestions: [
    { skill: 'sql', module_id: 'm1', module_title: 'SQL basics', track_slug: 'data-analysis', track_title: 'Data Analysis' },
    { skill: 'git', module_id: null, module_title: null, track_slug: null, track_title: null },
  ],
  explanation: 'You match 62%.', has_profile_text: false,
}

let answers: Record<string, unknown>
let calls: { path: string; method: string }[]

beforeEach(() => {
  calls = []
  answers = { '/api/opportunities/o1': opportunity, '/api/opportunities/o1/match': eligible, '/api/events?when=week': { dated: [], watch: [] } }
  window.scrollTo = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      calls.push({ path, method: init?.method ?? 'GET' })
      if (path === '/api/admin/check') return new Response('{"ok":true}', { status: 200 })
      if (path === '/api/dashboard') {
        return new Response(JSON.stringify({ full_name: 'Aisha Bello', recommended_track_slug: null, needs_onboarding: false, completed_lessons: 0, next_lesson: null, tracks: [] }), { status: 200 })
      }
      if (path in answers) return new Response(JSON.stringify(answers[path]), { status: 200 })
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('match card', () => {
  it('invites visitors to log in instead of showing a score', async () => {
    renderApp('/opportunities/o1')
    expect(await screen.findByText(/to see how well you match/i)).toBeTruthy()
    expect(calls.some((c) => c.path.endsWith('/match'))).toBe(false)
  })

  it('shows the score, what you have, what is missing, and which lesson closes each gap', async () => {
    renderApp('/opportunities/o1', loggedInAs(learner))
    expect(await screen.findByText('62%')).toBeTruthy()
    expect(screen.getByText(/learn the missing skills to reach 91%/i)).toBeTruthy()
    expect(screen.getByText(/you have: python/i)).toBeTruthy()
    const lesson = screen.getByRole('link', { name: /learn it in “sql basics”/i })
    expect(lesson.getAttribute('href')).toBe('/tracks/data-analysis')
    expect(screen.getByText(/no àǹfààní lesson yet for: git/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: /tell us about yourself/i })).toBeTruthy()
  })

  it('explains why you are not eligible instead of showing a score', async () => {
    answers['/api/opportunities/o1/match'] = { ...eligible, eligible: false, score: 0, reasons_failed: ['Only for people aged 35 or younger.'] }
    renderApp('/opportunities/o1', loggedInAs(learner))
    expect(await screen.findByText(/only for people aged 35 or younger/i)).toBeTruthy()
    expect(screen.queryByText('0%')).toBeNull()
  })
})

describe('dashboard matches', () => {
  it('lists the best matches with their score', async () => {
    answers['/api/matches'] = [{ ...opportunity, score: 88, matched_skills: [], missing_skills: [], explanation: 'You match 88%.' }]
    renderApp('/dashboard', loggedInAs(learner))
    expect(await screen.findByText('88% match')).toBeTruthy()
    expect(screen.getByRole('link', { name: /outreachy internships/i }).getAttribute('href')).toBe('/opportunities/o1')
  })

  it('says so honestly when nothing matches yet', async () => {
    answers['/api/matches'] = []
    renderApp('/dashboard', loggedInAs(learner))
    expect(await screen.findByText(/no verified opportunities match you yet/i)).toBeTruthy()
  })
})

describe('admin WhatsApp log', () => {
  const log = {
    configured: false, template_set: false, event_template_set: false, opted_in: 3, counts: { queued: 1, sent: 0, delivered: 0, failed: 0 },
    rows: [{ id: 'n1', created_at: '2026-12-18T10:00:00Z', learner: 'Aisha Bello', item: 'Outreachy Internships', template: null, status: 'queued', error: 'Waiting: WhatsApp is not fully set up.' }],
  }

  it('warns that alerts are only queued, shows names (no phone numbers) and lets the admin run the sweep', async () => {
    answers['/api/admin/whatsapp'] = log
    answers['/api/admin/alerts/run'] = { matched: 2, alerts: 1, sent: 0, queued: 1, failed: 0 }
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: 'WhatsApp' }))
    expect(await screen.findByText(/whatsapp is not fully set up, so alerts wait in the queue/i)).toBeTruthy()
    expect(screen.getByText('Aisha Bello')).toBeTruthy()
    expect(screen.queryByText(/\+234/)).toBeNull()
    expect((screen.getByRole('button', { name: /send queued alerts/i }) as HTMLButtonElement).disabled).toBe(true) // nothing can be sent yet
    fireEvent.click(screen.getByRole('button', { name: /run matching and alerts now/i }))
    expect(await screen.findByText(/2 matches, 1 new alerts/i)).toBeTruthy()
    await waitFor(() => expect(calls.some((c) => c.path === '/api/admin/alerts/run' && c.method === 'POST')).toBe(true))
  })

  it('shows the all-good message when WhatsApp is set up', async () => {
    answers['/api/admin/whatsapp'] = { ...log, configured: true, template_set: true, rows: [] }
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: 'WhatsApp' }))
    expect(await screen.findByText(/whatsapp is set up\./i)).toBeTruthy()
    expect(screen.getByText(/no messages yet/i)).toBeTruthy()
  })
})
