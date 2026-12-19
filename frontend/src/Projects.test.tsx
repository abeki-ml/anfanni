// Phase 6 tests: submitting a project shows the AI review honestly; the portfolio shows verified skills
// and a private portfolio is "not available".

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const project = {
  id: 'p1', title: 'AI assistant for a Kwara business', brief_md: 'Build a RAG assistant.', skills_verified: ['rag', 'python'], pass_mark: 70,
  track: { slug: 'ai-engineering', title: 'AI Engineering' }, submissions: [],
  rubric: [{ criterion: 'Working app', max_points: 60, description: 'It runs.' }, { criterion: 'README', max_points: 40, description: 'Clear.' }],
}
const review = {
  criteria: [
    { criterion: 'Working app', score: 50, max: 60, justification: 'It runs from the README.', tip: 'Add a health check.' },
    { criterion: 'README', score: 30, max: 40, justification: 'Clear steps.', tip: 'Add screenshots.' },
  ],
  total: 80, out_of: 100, percent: 80, summary: 'A solid first version.', top_strength: 'Clear idea.', top_fix: 'Add tests.',
  note: 'The AI read your write-up and link. It cannot open your code.',
}
const submission = {
  id: 's1', project_id: 'p1', project_title: project.title, repo_url: null, writeup: 'x', status: 'passed', score: 80, ai_score: 80,
  overridden: false, review, pass_mark: 70, review_label: 'AI review', created_at: null,
}

let posted: unknown
let portfolioStatus = 200

beforeEach(() => {
  posted = null
  portfolioStatus = 200
  window.scrollTo = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/projects/p1/submissions')) {
        posted = JSON.parse(String(init?.body))
        return new Response(JSON.stringify(submission), { status: 200 })
      }
      if (url.endsWith('/api/projects/p1')) return new Response(JSON.stringify(project), { status: 200 })
      if (url.includes('/api/portfolio/')) {
        return portfolioStatus === 200
          ? new Response(
              JSON.stringify({ name: 'Aisha Bello', username: 'aisha', bio: 'I build small AI helpers.', track: 'AI Engineering', is_public: true, is_owner: false, lessons_completed: 4,
                headline: null, target_role: null, links: { github: null, linkedin: null }, self_skills: [], case_studies: [], certificates: [], contact: null,
                skills: [{ name: 'rag', level: 'intermediate', evidence: { project: 'AI assistant for a Kwara business', score: 80, link: null } }],
                projects: [{ project: 'AI assistant for a Kwara business', score: 80, link: 'https://github.com/aisha/bot', summary: 'A solid first version.', label: 'AI review' }] }),
              { status: 200 },
            )
          : new Response(JSON.stringify({ detail: 'Portfolio not found.' }), { status: 404 })
      }
      return new Response('{}', { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('capstone project', () => {
  it('shows the rubric and rejects a write-up that is too short without calling the server', async () => {
    renderApp('/projects/p1', loggedInAs(learner))
    expect(await screen.findByText('Working app')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Your write-up'), { target: { value: 'too short' } })
    fireEvent.click(screen.getByRole('button', { name: /submit for review/i }))
    expect(await screen.findByText(/write at least 50 characters/i)).toBeTruthy()
    expect(posted).toBeNull()
  })

  it('submits, then shows the score, the label and the per-criterion feedback', async () => {
    renderApp('/projects/p1', loggedInAs(learner))
    fireEvent.change(await screen.findByLabelText('Your write-up'), { target: { value: 'I built a small assistant that answers price questions from a shop list. '.repeat(2) } })
    fireEvent.click(screen.getByRole('button', { name: /submit for review/i }))
    expect(await screen.findByText('80%')).toBeTruthy()
    expect(screen.getByText('AI review')).toBeTruthy() // not "checked by a mentor"
    expect(screen.getByText(/add a health check/i)).toBeTruthy()
    expect(screen.getByText(/skills are now verified/i)).toBeTruthy()
    expect(screen.getAllByText(/cannot open your code/i).length).toBe(2) // the warning above the form and the note in the review
    expect(posted).toMatchObject({ repo_url: null })
  })
})

describe('portfolio', () => {
  it('shows verified skills with their evidence and no contact details', async () => {
    renderApp('/p/aisha')
    expect(await screen.findByRole('heading', { level: 1, name: 'Aisha Bello' })).toBeTruthy()
    expect(screen.getByText('Verified')).toBeTruthy()
    expect(screen.getByText(/scored 80%/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: /view the project/i }).getAttribute('href')).toBe('https://github.com/aisha/bot')
    expect(document.body.textContent).not.toMatch(/@|whatsapp/i)
  })

  it('says "not available" for a private or missing portfolio', async () => {
    portfolioStatus = 404
    renderApp('/p/nobody')
    expect(await screen.findByText(/this portfolio is not available/i)).toBeTruthy()
  })
})
