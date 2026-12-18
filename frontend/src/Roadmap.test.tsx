// The roadmap: make one from the form, tick steps, ask the AI to change it, and see it on the dashboard.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'
import type { Roadmap } from './lib/api'
import { nextStep, parseSkills, percentDone, weeksLabel } from './lib/roadmap'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const roadmap = (overrides: Partial<Roadmap> = {}): Roadmap => ({
  title: 'From spreadsheets to data analyst',
  summary: 'A 6-week plan for your phone.',
  total_weeks: 6,
  goal: 'Get a remote data analyst job',
  hours_per_week: 5,
  device_access: 'phone_only',
  skills: ['Excel'],
  stages: [
    {
      id: 's1', title: 'Get comfortable with data', start_week: 1, end_week: 3, focus: 'Read and tidy a small table.',
      topics: [{ id: 's1-t1', text: 'What a data analyst does', done: false }],
      lessons: [
        { id: 's1-l1', lesson_id: 'abc', title: 'Spreadsheet basics', done: false, completed: false },
        { id: 's1-l2', lesson_id: 'def', title: 'Cleaning data', done: true, completed: true },
      ],
      practice: [{ id: 's1-p1', text: 'Clean a list of 20 sales', done: false }],
    },
    {
      id: 's2', title: 'Answer questions', start_week: 4, end_week: 4, focus: 'Make one chart.',
      topics: [{ id: 's2-t1', text: 'Pivot tables', done: false }], lessons: [], practice: [{ id: 's2-p1', text: 'Chart a week of sales', done: false }],
    },
  ],
  project: { id: 'project', title: 'My shop sales report', description: 'Analyse a month of sales.', deliverables: ['Clean sheet', 'One chart'], done: false },
  progress: { done: 1, total: 7 },
  ...overrides,
})

const DEFAULTS = { skills: ['spreadsheets'], hours_per_week: 5, device_access: 'phone_only' }

let state: { roadmap: Roadmap | null; defaults: typeof DEFAULTS; ai_available: boolean }
let calls: { method: string; url: string; body: unknown }[]
let nextResult: () => Response

beforeEach(() => {
  calls = []
  window.scrollTo = vi.fn()
  state = { roadmap: null, defaults: DEFAULTS, ai_available: true }
  nextResult = () => new Response(JSON.stringify({ roadmap: roadmap() }), { status: 200 })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (url.includes('/api/roadmap')) {
        calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
        return method === 'GET' ? new Response(JSON.stringify(state), { status: 200 }) : nextResult()
      }
      if (url.endsWith('/api/dashboard')) {
        return new Response(
          JSON.stringify({ full_name: 'Aisha Bello', recommended_track_slug: null, needs_onboarding: false, tracks: [], completed_lessons: 0, next_lesson: null }),
          { status: 200 },
        )
      }
      if (url.includes('/api/matches') || url.includes('/api/events')) return new Response(url.includes('/events') ? '{"dated":[],"watch":[]}' : '[]', { status: 200 })
      return new Response('{}', { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('making a roadmap', () => {
  it('fills the form from your profile and sends goal, skills, hours and device', async () => {
    renderApp('/roadmap', loggedInAs(learner))
    const goal = await screen.findByLabelText(/what is your goal/i)
    expect((screen.getByLabelText(/skills you already have/i) as HTMLInputElement).value).toBe('spreadsheets')
    expect((screen.getByLabelText(/your device/i) as HTMLSelectElement).value).toBe('phone_only')
    fireEvent.change(goal, { target: { value: 'Get a remote data analyst job' } })
    fireEvent.change(screen.getByLabelText(/skills you already have/i), { target: { value: 'Excel, spreadsheets, excel' } })
    fireEvent.change(screen.getByLabelText(/hours you can study/i), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: /make my roadmap/i }))
    expect(await screen.findByText('From spreadsheets to data analyst')).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      goal: 'Get a remote data analyst job', skills: ['Excel', 'spreadsheets'], hours_per_week: 8, device_access: 'phone_only',
    })
  })

  it('asks for a goal before calling the AI', async () => {
    renderApp('/roadmap', loggedInAs(learner))
    fireEvent.change(await screen.findByLabelText(/what is your goal/i), { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: /make my roadmap/i }))
    expect(await screen.findByText(/tell us your goal/i)).toBeTruthy()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows the server message if the AI could not make one', async () => {
    nextResult = () => new Response(JSON.stringify({ detail: 'The AI is busy right now. Please wait a minute and try again.' }), { status: 503 })
    renderApp('/roadmap', loggedInAs(learner))
    fireEvent.change(await screen.findByLabelText(/what is your goal/i), { target: { value: 'Become a data analyst' } })
    fireEvent.click(screen.getByRole('button', { name: /make my roadmap/i }))
    expect(await screen.findByText(/ai is busy right now/i)).toBeTruthy()
  })

  it('explains when the AI is not set up instead of showing a form that cannot work', async () => {
    state.ai_available = false
    renderApp('/roadmap', loggedInAs(learner))
    expect(await screen.findByText(/not switched on yet/i)).toBeTruthy()
    expect(screen.queryByLabelText(/what is your goal/i)).toBeNull()
  })
})

describe('your roadmap', () => {
  beforeEach(() => {
    state.roadmap = roadmap()
  })

  it('shows stages with weeks, our lessons as links, practice, the project and progress', async () => {
    renderApp('/roadmap', loggedInAs(learner))
    expect(await screen.findByText('Get comfortable with data')).toBeTruthy()
    expect(screen.getByText('Weeks 1 to 3')).toBeTruthy()
    expect(screen.getByText('Week 4')).toBeTruthy()
    expect(screen.getByText(/1 of 7 steps done/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Spreadsheet basics' }).getAttribute('href')).toBe('/lessons/abc')
    expect(screen.getByText('My shop sales report')).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: /roadmap progress/i }).getAttribute('aria-valuenow')).toBe('14')
  })

  it('a lesson you finished in Learn is ticked and cannot be un-ticked here', async () => {
    renderApp('/roadmap', loggedInAs(learner))
    await screen.findByText('Cleaning data')
    const box = screen.getByRole('checkbox', { name: /cleaning data/i }) as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(box.disabled).toBe(true)
  })

  it('ticking a step saves it and shows the new progress', async () => {
    const after = roadmap({ progress: { done: 2, total: 7 } })
    after.stages[0].topics[0].done = true
    nextResult = () => new Response(JSON.stringify({ roadmap: after }), { status: 200 })
    renderApp('/roadmap', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('checkbox', { name: /what a data analyst does/i }))
    expect(await screen.findByText(/2 of 7 steps done/i)).toBeTruthy()
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: expect.stringMatching(/\/api\/roadmap\/steps\/s1-t1$/), body: { done: true } })
    expect((screen.getByRole('checkbox', { name: /what a data analyst does/i }) as HTMLInputElement).checked).toBe(true)
  })

  it('shows a message and keeps the old state if a tick cannot be saved', async () => {
    nextResult = () => new Response(JSON.stringify({ detail: 'That step is not in your roadmap.' }), { status: 404 })
    renderApp('/roadmap', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('checkbox', { name: /pivot tables/i }))
    expect(await screen.findByText(/not in your roadmap/i)).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: /pivot tables/i }) as HTMLInputElement).checked).toBe(false)
  })

  it('asks the AI for a change and shows the new roadmap', async () => {
    nextResult = () => new Response(JSON.stringify({ roadmap: roadmap({ title: 'A slower plan' }) }), { status: 200 })
    renderApp('/roadmap', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('button', { name: 'Make it slower' }))
    fireEvent.click(screen.getByRole('button', { name: /update my roadmap/i }))
    expect(await screen.findByText('A slower plan')).toBeTruthy()
    expect(screen.getByText(/roadmap updated/i)).toBeTruthy()
    expect(calls.find((c) => c.url.endsWith('/adjust'))?.body).toEqual({ request: 'Make it slower' })
  })

  it('starting again warns that it replaces the roadmap and can be cancelled', async () => {
    renderApp('/roadmap', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('button', { name: /start again/i }))
    expect(screen.getByText(/replaces this one and clears your ticks/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /keep my current roadmap/i }))
    expect(await screen.findByText('Get comfortable with data')).toBeTruthy()
  })
})

describe('dashboard roadmap card', () => {
  it('shows progress and the next step', async () => {
    state.roadmap = roadmap()
    renderApp('/dashboard', loggedInAs(learner))
    const card = (await screen.findByText('From spreadsheets to data analyst')).closest('a') as HTMLElement
    expect(within(card).getByText(/1 of 7 steps done · next: what a data analyst does/i)).toBeTruthy()
    expect(card.getAttribute('href')).toBe('/roadmap')
  })

  it('invites you to make one when there is none', async () => {
    renderApp('/dashboard', loggedInAs(learner))
    expect(await screen.findByRole('link', { name: /make my roadmap/i })).toBeTruthy()
    await waitFor(() => expect(screen.queryByText(/steps done/i)).toBeNull())
  })
})

describe('roadmap helpers', () => {
  it('writes week ranges', () => {
    expect(weeksLabel({ start_week: 2, end_week: 2 })).toBe('Week 2')
    expect(weeksLabel({ start_week: 1, end_week: 3 })).toBe('Weeks 1 to 3')
  })
  it('finds the next unfinished step, then the project, then nothing', () => {
    const r = roadmap()
    expect(nextStep(r)).toBe('What a data analyst does')
    r.stages.forEach((s) => [...s.topics, ...s.lessons, ...s.practice].forEach((step) => (step.done = true)))
    expect(nextStep(r)).toBe('Project: My shop sales report')
    r.project.done = true
    expect(nextStep(r)).toBeNull()
  })
  it('works out the percentage and handles an empty plan', () => {
    expect(Math.round(percentDone(roadmap()))).toBe(14)
    expect(percentDone(roadmap({ progress: { done: 0, total: 0 } }))).toBe(0)
  })
  it('cleans the skills list', () => {
    expect(parseSkills(' Excel, ,spreadsheets,excel ,SQL')).toEqual(['Excel', 'spreadsheets', 'SQL'])
  })
})
