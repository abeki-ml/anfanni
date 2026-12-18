// Phase 5 tests: the onboarding form sends clear answers and shows the score breakdown;
// the mentor panel opens WhatsApp with the summary and never contains a number itself.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const saved = { skills: [], goals: [], interests: [], device_access: null, free_text: null, recommended: null, ai_available: true }
const result = {
  needs_choice: false, tied: [], recommended: { slug: 'data-analysis', title: 'Data Analysis' },
  explanation: 'We suggest Data Analysis because you already use spreadsheets.',
  start_lesson: { id: 'l1', title: 'What data analysts do' }, skills_saved: [], ai_used: false,
  breakdown: [
    { slug: 'data-analysis', title: 'Data Analysis', score: 5, reasons: ['+2: you already use spreadsheets'] },
    { slug: 'ai-engineering', title: 'AI Engineering', score: -2, reasons: ['-2: you only have a phone, and coding needs a laptop'] },
  ],
}

let posted: unknown
let opened: string[]

beforeEach(() => {
  posted = null
  opened = []
  window.scrollTo = vi.fn()
  window.open = vi.fn((url?: string | URL) => {
    opened.push(String(url))
    return null
  }) as typeof window.open
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/onboarding') && init?.method === 'POST') {
        posted = JSON.parse(String(init.body))
        return new Response(JSON.stringify(result), { status: 200 })
      }
      if (url.endsWith('/api/onboarding')) return new Response(JSON.stringify(saved), { status: 200 })
      if (url.endsWith('/api/mentors')) {
        return new Response(JSON.stringify([{ id: 'm1', name: 'Faridat Akindele', title: 'AI Engineer', areas: ['Data Analysis'], available_hours: null }]), { status: 200 })
      }
      if (url.endsWith('/api/mentor-requests')) {
        return new Response(JSON.stringify({ mentor: { name: 'Faridat Akindele' }, message: "Hi, I'm Aisha Bello from Àǹfààní. I'm learning Data Analysis.", link: 'https://wa.me/2349000000001?text=Hi' }), { status: 200 })
      }
      if (url.includes('/api/chat')) return new Response('[]', { status: 200 })
      return new Response('{}', { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('onboarding', () => {
  it('asks for a device before sending', async () => {
    renderApp('/onboarding', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('button', { name: /find my track/i }))
    expect(await screen.findByText(/choose the device you use most/i)).toBeTruthy()
    expect(posted).toBeNull()
  })

  it('sends the answers and shows the recommendation with its score table', async () => {
    renderApp('/onboarding', loggedInAs(learner))
    fireEvent.click(await screen.findByLabelText('Spreadsheets (Excel or Google Sheets)'))
    fireEvent.click(screen.getByLabelText('Work remotely'))
    fireEvent.change(screen.getByLabelText('What device do you use most?'), { target: { value: 'phone_only' } })
    fireEvent.click(screen.getByRole('button', { name: /find my track/i }))

    expect(await screen.findByRole('heading', { level: 1, name: /we suggest data analysis/i })).toBeTruthy()
    expect(posted).toMatchObject({ skills: [{ name: 'Spreadsheets', level: 'beginner' }], goals: ['remote'], device_access: 'phone_only' })
    expect(screen.getByText(/why this track/i)).toBeTruthy()
    expect(screen.getByText('+2: you already use spreadsheets')).toBeTruthy()
    expect(screen.getByRole('link', { name: /start with “what data analysts do”/i }).getAttribute('href')).toBe('/lessons/l1')
  })
})

describe('the two newer tracks in onboarding', () => {
  it('offers marketing and automation interests and the social media skill, and sends them', async () => {
    renderApp('/onboarding', loggedInAs(learner))
    fireEvent.click(await screen.findByLabelText('Social media (posting or selling online)'))
    fireEvent.click(screen.getByLabelText('Marketing and selling online'))
    fireEvent.click(screen.getByLabelText('Automating work with AI'))
    fireEvent.change(screen.getByLabelText('What device do you use most?'), { target: { value: 'phone_only' } })
    fireEvent.click(screen.getByRole('button', { name: /find my track/i }))
    await screen.findByRole('heading', { level: 1 })
    expect(posted).toMatchObject({ skills: [{ name: 'Social media', level: 'beginner' }], interests: ['marketing', 'automation'] })
  })
})

describe('mentor handover', () => {
  it('shows the mentor card without any phone number, then opens WhatsApp with the note', async () => {
    renderApp('/guide', loggedInAs(learner))
    fireEvent.click(await screen.findByRole('button', { name: /talk to a mentor/i }))
    expect(await screen.findByText('Faridat Akindele')).toBeTruthy()
    expect(screen.getByText(/hours not set yet/i)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/\+?234\d{8,}/) // no number anywhere on the page

    fireEvent.click(screen.getByRole('button', { name: /chat on whatsapp/i }))
    await waitFor(() => expect(opened).toEqual(['https://wa.me/2349000000001?text=Hi']))
    expect(await screen.findByText(/i'm learning data analysis/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: /open whatsapp/i }).getAttribute('href')).toContain('wa.me')
  })
})
