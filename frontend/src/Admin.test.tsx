// Phase 9 tests: the admin overview shows real numbers and the honest "needs attention" list; the learners tab hides private data.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { admin, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const stats = {
  impact: { users: 12, whatsapp_opt_ins: 7, event_alert_opt_ins: 3, lessons_completed: 40, projects_passed: 2, matches: 31, alerts_sent: 5, mentor_chats: 4, opportunities_listed: 6, events_listed: 3 },
  attention: {
    drafts: [{ id: 'd1', title: 'Draft one', type: 'grant' }], draft_count: 39, closing_soon: [{ id: 'c1', title: 'Closing grant', deadline: '2027-01-05' }],
    needs_recheck: [], stale_after_days: 30, failed_messages: 2, submissions_to_review: 1,
  },
  ai_usage: { requests_today: 37, from_backup_model: 4, daily_limit: 100, left_after_last_call: 63, backup_model_set: true },
  services: { database: true, ai: false, whatsapp: false, whatsapp_webhook_secret: false, mentor_available: true },
}
const users = {
  total: 1, by_track: [{ label: 'Data Analysis', count: 1 }], by_lga: [{ label: 'Ilorin West', count: 1 }], by_device: [{ label: 'phone only', count: 1 }],
  users: [{ name: 'Aisha Bello', username: 'aisha-bello', lga: 'Ilorin West', track: 'Data Analysis', lessons_completed: 3, joined: '2026-12-01' }],
}

let answers: Record<string, unknown>
beforeEach(() => {
  answers = { '/api/admin/stats': stats, '/api/admin/users': users }
  window.scrollTo = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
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

describe('admin overview', () => {
  it('opens on the overview with the impact numbers', async () => {
    renderApp('/admin', loggedInAs(admin))
    expect(await screen.findByText('Lessons completed')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('Lessons completed')).toBeTruthy()
    expect(screen.getByText(/counted from the database/i)).toBeTruthy()
  })

  it('shows how many AI requests were used today and how many came from the backup model', async () => {
    renderApp('/admin', loggedInAs(admin))
    expect(await screen.findByText('AI requests today')).toBeTruthy()
    expect(screen.getByText('Used today').parentElement?.textContent).toContain('37')
    expect(screen.getByText('Used today').parentElement?.textContent).toContain('/ 100')
    expect(screen.getByText('From the backup model').parentElement?.textContent).toContain('4')
    expect(screen.getByText(/groq’s count/i).parentElement?.textContent).toContain('63')
  })

  it('lists what needs attention and says which services are not set up', async () => {
    renderApp('/admin', loggedInAs(admin))
    expect(await screen.findByText(/waiting to be checked against the official source/i)).toBeTruthy()
    expect(screen.getByText(/closing grant closes on 5 jan 2027/i)).toBeTruthy()
    expect(screen.getByText(/2/, { selector: 'strong' })).toBeTruthy()
    expect(screen.getByText(/add groq_api_key and groq_model/i)).toBeTruthy()
    expect(screen.getByText(/alerts are queued, not sent/i)).toBeTruthy()
  })

  it('jumps to the right tab from an attention item', async () => {
    answers['/api/admin/opportunities'] = []
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: /open the list/i }))
    expect(await screen.findByRole('button', { name: /new opportunity/i })).toBeTruthy()
  })

  it('says so when nothing is waiting', async () => {
    answers['/api/admin/stats'] = { ...stats, attention: { ...stats.attention, drafts: [], draft_count: 0, closing_soon: [], failed_messages: 0, submissions_to_review: 0 } }
    renderApp('/admin', loggedInAs(admin))
    expect(await screen.findByText(/nothing is waiting for you/i)).toBeTruthy()
  })
})

describe('learners tab', () => {
  it('shows counts and names, and never an email or phone number', async () => {
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: 'Learners' }))
    expect(await screen.findByText('Aisha Bello')).toBeTruthy()
    expect(screen.getByText('By track')).toBeTruthy()
    expect(screen.queryByText(/@/)).toBeNull()
    expect(screen.queryByText(/\+234/)).toBeNull()
  })
})
