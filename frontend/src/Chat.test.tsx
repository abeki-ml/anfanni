// Phase 4 tests: the Career Guide chat sends your question, shows the answer and its sources,
// and shows a clear message when the AI is not available.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

let guideAnswer: { status: number; body: unknown }
let sentBody: unknown

beforeEach(() => {
  sentBody = null
  window.scrollTo = vi.fn()
  guideAnswer = { status: 200, body: { reply: 'Start with **Data Analysis**.', sources: [{ lesson_id: 'l1', title: '1.2 Spreadsheet basics' }] } }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/chat?context=guide')) return new Response('[]', { status: 200 })
      if (url.endsWith('/api/guide/chat')) {
        sentBody = JSON.parse(String(init?.body))
        return new Response(JSON.stringify(guideAnswer.body), { status: guideAnswer.status })
      }
      return new Response('{}', { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function ask(question: string) {
  const box = await screen.findByLabelText(/your message to the career guide/i)
  fireEvent.change(box, { target: { value: question } })
  fireEvent.click(screen.getByRole('button', { name: /send message/i }))
}

describe('Career Guide chat', () => {
  it('sends the question and shows the answer with its sources', async () => {
    renderApp('/guide', loggedInAs(learner))
    await ask('Which track suits me?')
    expect(await screen.findByText('Data Analysis')).toBeTruthy() // rendered from Markdown bold
    expect(screen.getByText(/based on: 1\.2 spreadsheet basics/i)).toBeTruthy()
    expect(sentBody).toEqual({ message: 'Which track suits me?' })
  })

  it('offers example questions that send themselves', async () => {
    renderApp('/guide', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('button', { name: /only have a phone/i }))
    expect(await screen.findByText('Data Analysis')).toBeTruthy()
    expect(sentBody).toEqual({ message: 'Which track should I start with if I only have a phone?' })
  })

  it('shows the server message when the AI is not set up', async () => {
    guideAnswer = { status: 503, body: { detail: 'The AI assistant is not set up yet. Please try again later.' } }
    renderApp('/guide', loggedInAs(learner))
    await ask('Hello there')
    expect(await screen.findByText(/not set up yet/i)).toBeTruthy()
  })

  it('does not send a one-letter message', async () => {
    renderApp('/guide', loggedInAs(learner))
    const box = await screen.findByLabelText(/your message to the career guide/i)
    fireEvent.change(box, { target: { value: 'a' } })
    expect(screen.getByRole('button', { name: /send message/i }).hasAttribute('disabled')).toBe(true)
  })
})
