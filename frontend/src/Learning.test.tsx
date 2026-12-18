// Phase 3 tests: the quiz grades through the server, shows explanations, and text-only mode hides the video.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const lesson = (video: boolean) => ({
  id: 'abc', title: 'What a large language model is', track: { slug: 'ai-engineering', title: 'AI Engineering' },
  module: { order: 1, title: 'How LLMs work' }, order: 2, notes_md: 'Notes here', practice_task_md: null, est_minutes: 30,
  video: video ? { youtube_id: 'zjkBMFhNj_g', title: 'Intro to LLMs', creator: 'Andrej Karpathy', url: 'https://www.youtube.com/watch?v=zjkBMFhNj_g', minutes: 25 } : null,
  resource: null,
  quiz: [{ id: 'q1', question: 'What is a token?', options: ['A password', 'A small chunk of text'] }],
  pass_mark: 60, progress: { completed: false, best_score: null }, previous_lesson_id: null, next_lesson_id: 'next',
})

let sent: unknown = null

function backend(withVideo: boolean, score: number) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/lessons/abc/quiz')) {
        sent = JSON.parse(String(init?.body))
        return new Response(
          JSON.stringify({
            score, passed: score >= 60, pass_mark: 60, best_score: score, completed: score >= 60,
            results: [{ question_id: 'q1', chosen_index: 1, correct: score === 100, correct_index: 1, explanation: 'Models read tokens.' }],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/api/chat')) return new Response('[]', { status: 200 }) // the tutor's saved messages
      return new Response(JSON.stringify(lesson(withVideo)), { status: 200 })
    }),
  )
}

beforeEach(() => {
  sent = null
  window.scrollTo = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('lesson quiz', () => {
  it('sends the chosen answers to the server and shows the explanation and result', async () => {
    backend(false, 100)
    renderApp('/lessons/abc', loggedInAs(learner))
    fireEvent.click(await screen.findByLabelText('A small chunk of text'))
    fireEvent.click(screen.getByRole('button', { name: /check answers/i }))
    expect(await screen.findByText(/you scored 100%/i)).toBeTruthy()
    expect(screen.getByText(/models read tokens/i)).toBeTruthy()
    expect(sent).toEqual({ answers: [1] })
    expect(screen.getByText(/^completed$/i)).toBeTruthy()
  })

  it('offers a retake when the score is below the pass mark', async () => {
    backend(false, 0)
    renderApp('/lessons/abc', loggedInAs(learner))
    fireEvent.click(await screen.findByLabelText('A password'))
    fireEvent.click(screen.getByRole('button', { name: /check answers/i }))
    expect(await screen.findByText(/you need 60% to complete/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /retake the quiz/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /check answers/i })).toBeTruthy())
  })
})

describe('video and text-only mode', () => {
  it('shows the video with its creator credited', async () => {
    backend(true, 100)
    renderApp('/lessons/abc', loggedInAs(learner))
    const frame = (await screen.findByTitle('Intro to LLMs')) as HTMLIFrameElement
    expect(frame.src).toContain('youtube-nocookie.com/embed/zjkBMFhNj_g')
    expect(screen.getByText(/by Andrej Karpathy/i)).toBeTruthy()
  })

  it('hides the video in text-only mode and remembers the choice', async () => {
    backend(true, 100)
    renderApp('/lessons/abc', loggedInAs(learner))
    fireEvent.click(await screen.findByLabelText(/text-only mode/i))
    expect(screen.queryByTitle('Intro to LLMs')).toBeNull()
    expect(localStorage.getItem('anfanni-text-only')).toBe('1')
  })
})

describe('the tracks list', () => {
  it('shows every track in the order the server sends, with its level', async () => {
    const track = (slug: string, title: string, level: string) => ({
      slug, title, level, summary: `${title} summary`, who_its_for: 'x', device_needed: 'A phone is enough',
      module_count: 6, lesson_count: 3, estimated_hours: 3,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify([
            track('digital-marketing-ai', 'Digital Marketing with AI', 'Beginner'),
            track('data-analysis', 'Data Analysis', 'Beginner'),
            track('ai-automation-agents', 'AI Automation & Agents', 'Intermediate'),
            track('ai-engineering', 'AI Engineering', 'Intermediate'),
            track('ml-engineering', 'Machine Learning Engineering', 'Advanced'),
          ]),
          { status: 200 },
        ),
      ),
    )
    renderApp('/tracks')
    expect(await screen.findByText('Digital Marketing with AI')).toBeTruthy()
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titles.slice(0, 5)).toEqual([
      'Digital Marketing with AI', 'Data Analysis', 'AI Automation & Agents', 'AI Engineering', 'Machine Learning Engineering',
    ])
    expect(screen.getAllByText('Beginner').length).toBe(2)
    expect(screen.getByText('Advanced')).toBeTruthy()
  })
})
