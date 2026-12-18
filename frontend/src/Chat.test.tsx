// The mentor chat: sends your question, shows what the AI is doing while it works ("Searching verified
// opportunities…"), shows the answer, and shows a clear message when the AI is not available.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const lines = (...events: object[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n'

const REPLY = { type: 'reply', reply: 'Start with **Data Analysis**.', sources: [], tools: [] }

let streamAnswer: () => Response
let sentBody: unknown
let sentTo: string

beforeEach(() => {
  sentBody = null
  sentTo = ''
  window.scrollTo = vi.fn()
  streamAnswer = () => new Response(lines(REPLY), { status: 200 })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/chat?context=')) return new Response('[]', { status: 200 })
      if (url.endsWith('/stream')) {
        sentTo = url
        sentBody = JSON.parse(String(init?.body))
        return streamAnswer()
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
  it('sends the question to the streaming endpoint and shows the answer', async () => {
    renderApp('/guide', loggedInAs(learner))
    await ask('Which track suits me?')
    expect(await screen.findByText('Data Analysis')).toBeTruthy() // rendered from Markdown bold
    expect(sentBody).toEqual({ message: 'Which track suits me?' })
    expect(sentTo).toMatch(/\/api\/guide\/chat\/stream$/)
  })

  it('shows what the AI checked under the answer, including "none found"', async () => {
    streamAnswer = () =>
      new Response(
        lines(
          { type: 'tool', name: 'search_opportunities', label: 'Searching verified opportunities…', state: 'running' },
          { type: 'tool', name: 'search_opportunities', label: 'Searched verified opportunities', state: 'done', count: 0 },
          { ...REPLY, reply: 'I found no verified internships right now.', tools: [{ name: 'search_opportunities', label: 'Searched verified opportunities', count: 0 }] },
        ),
        { status: 200 },
      )
    renderApp('/guide', loggedInAs(learner))
    await ask('Any internships?')
    expect(await screen.findByText(/no verified internships/i)).toBeTruthy()
    expect(screen.getByText(/searched verified opportunities · none found/i)).toBeTruthy()
  })

  it('shows "Searching verified opportunities…" while the AI is still working', async () => {
    let finish: () => void = () => undefined
    streamAnswer = () => {
      const encoder = new TextEncoder()
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(lines({ type: 'tool', name: 'search_opportunities', label: 'Searching verified opportunities…', state: 'running' })))
            finish = () => {
              controller.enqueue(encoder.encode(lines({ ...REPLY, reply: 'Here you go.' })))
              controller.close()
            }
          },
        }),
        { status: 200 },
      )
    }
    renderApp('/guide', loggedInAs(learner))
    await ask('Any internships?')
    expect(await screen.findByText('Searching verified opportunities…')).toBeTruthy()
    finish()
    expect(await screen.findByText('Here you go.')).toBeTruthy()
    expect(screen.queryByText('Searching verified opportunities…')).toBeNull()
  })

  it('opens our own lesson links inside the app, and other links in a new tab', async () => {
    streamAnswer = () =>
      new Response(lines({ ...REPLY, reply: 'Try [Spreadsheet basics](/lessons/abc) and [Kaggle](https://www.kaggle.com/learn).' }), { status: 200 })
    renderApp('/guide', loggedInAs(learner))
    await ask('Where do I start?')
    const ours = (await screen.findByRole('link', { name: 'Spreadsheet basics' })) as HTMLAnchorElement
    expect(ours.getAttribute('href')).toBe('/lessons/abc')
    expect(ours.getAttribute('target')).toBeNull()
    const outside = screen.getByRole('link', { name: 'Kaggle' })
    expect(outside.getAttribute('target')).toBe('_blank')
    expect(outside.getAttribute('rel')).toContain('noopener')
  })

  it('offers example questions that send themselves, including internships and events', async () => {
    renderApp('/guide', loggedInAs(learner))
    expect(await screen.findByRole('button', { name: /any internships open right now/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /tech events happening this week/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /only have a phone/i }))
    expect(await screen.findByText('Data Analysis')).toBeTruthy()
    expect(sentBody).toEqual({ message: 'Which track should I start with if I only have a phone?' })
  })

  it('shows the server message when the AI is not set up (before the stream starts)', async () => {
    streamAnswer = () => new Response(JSON.stringify({ detail: 'The AI assistant is not set up yet. Please try again later.' }), { status: 503 })
    renderApp('/guide', loggedInAs(learner))
    await ask('Hello there')
    expect(await screen.findByText(/not set up yet/i)).toBeTruthy()
  })

  it('shows a failure that happens in the middle of the stream', async () => {
    streamAnswer = () => new Response(lines({ type: 'error', status: 503, message: 'The AI is busy right now. Please wait a minute and try again.' }), { status: 200 })
    renderApp('/guide', loggedInAs(learner))
    await ask('Hello there')
    expect(await screen.findByText(/ai is busy right now/i)).toBeTruthy()
  })

  it('says so when the answer never arrives', async () => {
    streamAnswer = () => new Response('', { status: 200 })
    renderApp('/guide', loggedInAs(learner))
    await ask('Hello there')
    expect(await screen.findByText(/did not finish answering/i)).toBeTruthy()
  })

  it('does not send a one-letter message', async () => {
    renderApp('/guide', loggedInAs(learner))
    const box = await screen.findByLabelText(/your message to the career guide/i)
    fireEvent.change(box, { target: { value: 'a' } })
    expect(screen.getByRole('button', { name: /send message/i }).hasAttribute('disabled')).toBe(true)
  })

  it('links to the roadmap maker', async () => {
    renderApp('/guide', loggedInAs(learner))
    expect(((await screen.findByRole('link', { name: /my roadmap/i })) as HTMLAnchorElement).getAttribute('href')).toBe('/roadmap')
  })
})
