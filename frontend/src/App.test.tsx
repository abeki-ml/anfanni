// Routes and navigation tests: every page loads, members-only pages need a login,
// the admin link and the admin page are guarded, and dark mode works.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { resolveTheme } from './lib/theme'
import { admin, learner, loggedInAs, renderApp } from './test-utils'

// A pretend login service: it always has a saved login token.
vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

let adminAnswer = 200 // what the pretend backend says to "is this person an admin?"

// Pretend answers from the backend, one per address the pages ask for.
const lessonRef = { id: 'abc', order: 1, title: 'What an AI engineer does', est_minutes: 10, has_video: false, completed: false }
const fakeAnswers: Record<string, unknown> = {
  '/api/tracks': [{ slug: 'data-analysis', title: 'Data Analysis', summary: 'Learn data.', device_needed: 'Phone', skills_taught: [], module_count: 1, lesson_count: 1 }],
  '/api/tracks/data-analysis': {
    slug: 'data-analysis', title: 'Data Analysis', summary: 'Learn data.', who_its_for: 'Beginners', device_needed: 'Phone',
    skills_taught: [], tools: [{ label: 'Languages', items: ['SQL'] }], projects: [], lesson_count: 1, completed_count: 0, next_lesson_id: null,
    modules: [{ id: 'm1', order: 1, title: 'Thinking like an analyst', summary: 'Start here.', skills: [], lessons: [lessonRef] }],
  },
  '/api/lessons/abc': {
    id: 'abc', title: 'What an AI engineer does', track: { slug: 'ai-engineering', title: 'AI Engineering' }, module: { order: 1, title: 'How LLMs work' },
    order: 1, notes_md: '## Notes\n\nHello', practice_task_md: 'Write three sentences.', est_minutes: 10, video: null, resource: null,
    quiz: [{ id: 'q1', question: 'Pick one', options: ['A', 'B', 'C'] }], pass_mark: 60,
    progress: { completed: false, best_score: null }, previous_lesson_id: null, next_lesson_id: null,
  },
  '/api/opportunities': [],
  '/api/opportunities/abc': {
    id: 'abc', title: 'Outreachy Internships', organisation: 'Outreachy', type: 'internship', event_type: null, status: 'open', location_scope: 'remote_global',
    deadline: '2027-03-30', deadline_note: null, closing_soon: false, event_start: null, event_end: null, time_known: false, venue: null, city: null, mode: null,
    cost: null, price_note: null, recurrence_note: null, topics: [], source_url: 'https://www.outreachy.org', source_type: 'official',
    last_checked_at: '2026-12-10T10:00:00Z', verified: true, description: 'Paid remote internships.', eligibility_text: null, benefits: null,
    application_url: null, registration_url: null, organiser_community: null,
  },
  '/api/matches': [],
  '/api/events': { dated: [], watch: [] },
  '/api/events?when=week': { dated: [], watch: [] },
  '/api/communities': [],
  '/api/admin/opportunities': [],
  '/api/portfolio/aisha': { name: 'Aisha Bello', username: 'aisha', bio: null, track: null, skills: [], projects: [], lessons_completed: 0, is_public: true, is_owner: false },
  '/api/projects/abc': { id: 'abc', title: 'AI assistant for a Kwara business', brief_md: 'Build it.', rubric: [{ criterion: 'Working app', max_points: 100, description: 'Runs.' }], skills_verified: ['rag'], track: { slug: 'ai-engineering', title: 'AI Engineering' }, pass_mark: 70, submissions: [] },
  '/api/onboarding': { skills: [], goals: [], interests: [], device_access: null, free_text: null, recommended: null, ai_available: false },
  '/api/dashboard': {
    full_name: 'Aisha Bello', recommended_track_slug: null, needs_onboarding: true, completed_lessons: 0, next_lesson: null,
    tracks: [{ slug: 'data-analysis', title: 'Data Analysis', lesson_count: 1, completed_count: 0, recommended: false }],
  },
}

beforeEach(() => {
  adminAnswer = 200
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      if (path === '/api/admin/check') {
        return adminAnswer === 200
          ? new Response(JSON.stringify({ ok: true }), { status: 200 })
          : new Response(JSON.stringify({ detail: 'Not allowed.' }), { status: adminAnswer })
      }
      if (path.startsWith('/api/chat')) return new Response('[]', { status: 200 })
      if (path in fakeAnswers) return new Response(JSON.stringify(fakeAnswers[path]), { status: 200 })
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    }),
  )
  window.scrollTo = vi.fn() // jsdom does not implement scrolling
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.documentElement.classList.remove('dark')
  localStorage.clear()
})

const heading = (name: RegExp) => screen.findByRole('heading', { level: 1, name })

// [address, text of the page's main (level 1) heading]
const openPages: [string, RegExp][] = [
  ['/', /find real opportunities in kwara/i],
  ['/auth', /^log in$/i],
  ['/auth?mode=signup', /create your account/i],
  ['/privacy', /privacy notice/i],
  ['/p/aisha', /^aisha bello$/i],
  ['/tracks', /learning tracks/i],
  ['/tracks/data-analysis', /^data analysis$/i],
  ['/opportunities', /^opportunities$/i],
  ['/opportunities/abc', /^outreachy internships$/i],
  ['/design', /design system/i],
]

const membersPages: [string, RegExp][] = [
  ['/dashboard', /^welcome, aisha$/i],
  ['/guide', /career guide/i],
  ['/onboarding', /find your track/i],
  ['/lessons/abc', /^what an ai engineer does$/i],
  ['/projects/abc', /^ai assistant for a kwara business$/i],
  ['/roadmap', /^my roadmap$/i],
  ['/profile', /your profile/i],
  ['/admin', /^admin$/i],
]

describe('routes', () => {
  it.each(openPages)('%s loads for a visitor who is not logged in', async (path, expected) => {
    renderApp(path)
    expect(await heading(expected)).toBeTruthy()
  })

  it.each(membersPages)('%s loads for a logged-in learner', async (path, expected) => {
    renderApp(path, loggedInAs(learner))
    expect(await heading(expected)).toBeTruthy()
  })

  it.each(membersPages)('%s sends a visitor who is not logged in to the login page', async (path) => {
    renderApp(path)
    expect(await heading(/^log in$/i)).toBeTruthy()
  })

  it('waits for the saved login to be checked before deciding', () => {
    renderApp('/dashboard', { loading: true })
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 1, name: /^log in$/i })).toBeNull()
  })

  it('shows the 404 page for an unknown address', async () => {
    renderApp('/this-page-does-not-exist')
    expect(await heading(/page not found/i)).toBeTruthy()
  })

  it('shows the backend connection result on the design page', async () => {
    renderApp('/design')
    expect(await screen.findByText(/connected\. the backend says/i)).toBeTruthy()
  })

  it('shows the learner their progress on the dashboard', async () => {
    renderApp('/dashboard', loggedInAs(learner))
    expect(await screen.findByText(/find my track/i)).toBeTruthy()
    expect(screen.getByText('0 of 1')).toBeTruthy()
  })

  it('shows a lesson with its notes, practice task and quiz', async () => {
    renderApp('/lessons/abc', loggedInAs(learner))
    expect(await screen.findByText('Write three sentences.')).toBeTruthy()
    expect(screen.getByText(/pick one/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /check answers/i }).hasAttribute('disabled')).toBe(true) // nothing answered yet
  })
})

describe('navigation', () => {
  it('lists the five main places for learners (sidebar and phone bar)', () => {
    renderApp('/dashboard', loggedInAs(learner))
    for (const name of ['Dashboard', 'Learn', 'Career Guide', 'Opportunities', 'Profile']) {
      expect(screen.getAllByRole('link', { name }).length).toBe(2)
    }
  })

  it('marks the current page in the navigation', () => {
    renderApp('/guide', loggedInAs(learner))
    const links = screen.getAllByRole('link', { name: 'Career Guide' })
    expect(links.every((link) => link.getAttribute('aria-current') === 'page')).toBe(true)
  })

  it('shows a Log in button, not a profile link, to visitors', () => {
    renderApp('/tracks')
    expect(screen.getAllByRole('link', { name: 'Log in' }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: 'Your profile' })).toBeNull()
  })

  it('shows the Admin link only to admins', () => {
    renderApp('/dashboard', loggedInAs(learner))
    expect(screen.queryByRole('link', { name: /^admin$/i })).toBeNull()
    cleanup()
    renderApp('/dashboard', loggedInAs(admin))
    expect(screen.getAllByRole('link', { name: /^admin$/i }).length).toBe(2)
  })
})

describe('admin page', () => {
  it('lets an admin in when the server says yes', async () => {
    renderApp('/admin', loggedInAs(admin))
    expect(await screen.findByRole('button', { name: /opportunities and events/i })).toBeTruthy()
  })

  it('shows "Not allowed" when the server says 403, even if the menu was edited', async () => {
    adminAnswer = 403
    renderApp('/admin', loggedInAs(learner))
    expect(await screen.findByText(/not allowed/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /opportunities and events/i })).toBeNull()
  })
})

describe('dark mode', () => {
  it('prefers what the person saved, then the device setting', () => {
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme(null, true)).toBe('dark')
    expect(resolveTheme(null, false)).toBe('light')
    expect(resolveTheme('nonsense', true)).toBe('dark') // ignores bad saved values
  })

  it('the toggle button switches the page and remembers the choice', () => {
    renderApp('/')
    fireEvent.click(screen.getByRole('button', { name: /switch to dark mode/i }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem('anfanni-theme')).toBe('dark')

    fireEvent.click(screen.getByRole('button', { name: /switch to light mode/i }))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem('anfanni-theme')).toBe('light')
  })
})
