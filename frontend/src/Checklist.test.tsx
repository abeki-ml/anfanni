// Phase 21, Part 2: the portfolio checklist (dashboard and track page) and the "what's next" guide at 80% of the chapters.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

type Item = Record<string, unknown>
const item = (level: string, label: string, over: Item = {}): Item => ({
  level, level_label: label, start_after_chapter: 18, when_to_start: 'after chapter 18', brief_id: `b-${level}`, title: `${label} project`, description: `The ${level} problem in one sentence.`,
  client: 'A store (practice scenario, not a real company)', project_id: null, status: 'not_started', status_label: 'Not started', ...over,
})
let plan: { role: { slug: string; title: string }; items: Item[]; ready: number; total: number }
let guide: { show: boolean; steps: Item[] }
let calls: { method: string; path: string }[]

const steps = (doneKeys: string[]): Item[] => [
  { key: 'projects', title: 'Finish your 3 portfolio projects', done: doneKeys.includes('projects'), detail: '1 of 3 ready', to: '/build' },
  { key: 'present', title: 'Present them: a case study, GitHub and LinkedIn', done: doneKeys.includes('present'), detail: 'Not started', to: '/build' },
  { key: 'cv', title: 'Build your CV', done: doneKeys.includes('cv'), detail: 'Not saved yet', to: '/build/cv' },
  { key: 'apply', title: 'Apply to opportunities matched to you', done: false, detail: 'Opportunities that fit your skills are listed for you', to: '/opportunities' },
]

beforeEach(() => {
  window.scrollTo = vi.fn()
  calls = []
  plan = {
    role: { slug: 'data-analyst', title: 'Data Analyst' }, ready: 1, total: 3,
    items: [
      item('beginner', 'Beginner', { status: 'done', status_label: 'Done', project_id: 'p1' }),
      item('intermediate', 'Intermediate', { when_to_start: 'after chapter 35', status: 'in_progress', status_label: 'In progress', project_id: 'p2' }),
      item('capstone', 'Capstone', { when_to_start: 'after chapter 56' }),
    ],
  }
  guide = { show: false, steps: [] }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const method = init?.method ?? 'GET'
      calls.push({ method, path })
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 })
      if (path === '/api/me/learning') {
        return json({
          active_track: { slug: 'data-analysis', title: 'Data Analysis', level: 'Beginner' }, checklist: plan, whats_next: guide,
          chapters: { done: 10, total: 70, percent: 14, needed: 56, enough: guide.show, next: { id: 'c11', position: 11, title: 'Part 11', start_seconds: 600 }, video_id: 'v1', position_seconds: 0 },
        })
      }
      if (path.startsWith('/api/build/briefs/') && path.endsWith('/start')) return json({ id: 'new-project' })
      if (path.startsWith('/api/build/projects/')) return new Response(JSON.stringify({ detail: 'Not needed in this test.' }), { status: 404 })
      if (path === '/api/dashboard') return json({ full_name: 'Aisha Bello', recommended_track_slug: null, active_track_slug: 'data-analysis', needs_onboarding: false, completed_lessons: 0, next_lesson: null, tracks: [] })
      if (path.startsWith('/api/tracks/') && path.endsWith('/course')) return json({ track: { slug: 'data-analysis', title: 'Data Analysis' }, videos: [], progress: null, go_deeper: [] })
      if (path.startsWith('/api/tracks/')) return json({ slug: 'data-analysis', title: 'Data Analysis', level: 'Beginner', summary: 'S', who_its_for: 'W', device_needed: 'Phone', skills_taught: [], tools: [], modules: [], lesson_count: 3, completed_count: 0, projects: [], next_lesson_id: null })
      if (path.startsWith('/api/chat')) return json([])
      return json({})
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (path: string) => renderApp(path, loggedInAs(learner))

describe.each([['the dashboard', '/dashboard'], ['the track page', '/tracks/data-analysis']])('the checklist on %s', (_name, path) => {
  it('is there from the start, with the role, the three projects and "Portfolio ready: X of 3"', async () => {
    open(path)
    expect(await screen.findByRole('heading', { name: 'Your portfolio checklist (Data Analyst)' })).toBeTruthy()
    expect(screen.getByTestId('portfolio-ready').textContent).toBe('Portfolio ready: 1 of 3')
    expect(['beginner', 'intermediate', 'capstone'].every((level) => screen.queryByTestId(`plan-${level}`))).toBe(true)
  })

  it('tells each project\'s description, when to start it and its status', async () => {
    open(path)
    const capstone = await screen.findByTestId('plan-capstone')
    expect(within(capstone).getByText('Capstone project')).toBeTruthy()
    expect(within(capstone).getByText('The capstone problem in one sentence.')).toBeTruthy()
    expect(within(capstone).getByText('Start after chapter 56')).toBeTruthy()
    expect(within(capstone).getByText('Not started')).toBeTruthy()
    expect(within(screen.getByTestId('plan-intermediate')).getByText('In progress')).toBeTruthy()
    expect(within(screen.getByTestId('plan-beginner')).getByText('Done')).toBeTruthy()
    expect(within(screen.getByTestId('plan-beginner')).queryByText(/start after/i)).toBeNull() // no "start" hint for a finished project
  })

  it('opens a started project, and starts then opens one that is not started (with the Project Coach)', async () => {
    open(path)
    const intermediate = await screen.findByTestId('plan-intermediate')
    expect(within(intermediate).getByRole('button', { name: /continue with the project coach/i })).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('plan-capstone')).getByRole('button', { name: /start with the project coach/i }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/build/briefs/b-capstone/start')).toBe(true))
  })

  it('says "being prepared" for a project that is not published yet', async () => {
    plan.items[2] = item('capstone', 'Capstone', { brief_id: null, title: null, description: null, status: 'coming_soon', status_label: 'Coming soon' })
    open(path)
    const capstone = await screen.findByTestId('plan-capstone')
    expect(within(capstone).getByText(/being prepared/i)).toBeTruthy()
    expect(within(capstone).queryByRole('button')).toBeNull()
  })
})

describe('the "what\'s next" guide', () => {
  it('is hidden until the learner has ticked 80% of the chapters', async () => {
    open('/dashboard')
    await screen.findByRole('heading', { name: /your portfolio checklist/i })
    expect(screen.queryByText(/you've finished/i)).toBeNull()
  })

  it.each([['the dashboard', '/dashboard'], ['the track page', '/tracks/data-analysis']])('shows four steps with a button each, on %s', async (_name, path) => {
    guide = { show: true, steps: steps(['projects']) }
    open(path)
    expect(await screen.findByRole('heading', { name: "You've finished — here's what's next" })).toBeTruthy()
    const targets = { projects: '/build', present: '/build', cv: '/build/cv', apply: '/opportunities' } as const
    for (const [key, to] of Object.entries(targets)) {
      const row = screen.getByTestId(`next-${key}`)
      expect(within(row).getByRole('link').getAttribute('href')).toBe(to)
    }
    expect(within(screen.getByTestId('next-apply')).getByRole('link').textContent).toMatch(/see my matches/i)
  })

  it('ticks the steps that are already done', async () => {
    guide = { show: true, steps: steps(['projects', 'cv']) }
    open('/dashboard')
    await screen.findByTestId('next-cv')
    expect(screen.getByTestId('next-projects').textContent).toContain('(done)')
    expect(screen.getByTestId('next-cv').textContent).toContain('(done)')
    expect(screen.getByTestId('next-present').textContent).not.toContain('(done)')
    expect(screen.getByTestId('next-apply').textContent).not.toContain('(done)')
    expect(screen.getByText(/2 of 4 done/)).toBeTruthy()
  })
})
