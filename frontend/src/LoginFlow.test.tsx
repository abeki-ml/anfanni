// "Sign up and log in don't work" (Phase 21 bug). Real AuthProvider, real pages, a login service we control.
// Causes found in the browser:
//  1. A leftover demo copy in the browser: its late "is it still alive?" answer, and the demo being ended, WIPED the real login.
//  2. Right after sign-up the first "who am I?" answer ("404, no profile yet") arrived AFTER the profile was saved and overwrote it.
//  3. A logged-in account without a saved profile (or a server that did not answer) got a spinner or a dead end instead of a message.
//  4. If the login library could not be downloaded, pressing Log in did nothing and said nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import App from './App'
import { AuthProvider } from './components/AuthProvider'

type Listener = (event: string, session: unknown) => void
const service = vi.hoisted(() => ({ listeners: new Set<(event: string, session: unknown) => void>(), session: null as unknown, signUp: vi.fn(), signIn: vi.fn() }))
vi.mock('./lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: service.session } }),
      onAuthStateChange: (listener: Listener) => {
        service.listeners.add(listener)
        return { data: { subscription: { unsubscribe: () => void service.listeners.delete(listener) } } }
      },
      signInWithPassword: (...args: unknown[]) => service.signIn(...args),
      signUp: (...args: unknown[]) => service.signUp(...args),
      signOut: async () => ({ error: null }),
    },
  },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const USER = { id: '11111111-1111-1111-1111-111111111111', email: 'aisha@example.com', user_metadata: {} }
const REAL = { access_token: 'real-token', user: USER }
const profile = { id: USER.id, email: USER.email, full_name: 'Aisha Bello', username: 'aisha-bello', whatsapp_number: null, whatsapp_opt_in: false, event_alerts_opt_in: false, lga: null, age_range: '18-24', education_level: 'ond', role: 'learner', created_at: '2026-12-19T10:00:00Z' }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

function loginAs(session = REAL) {
  service.session = session
  service.listeners.forEach((listener) => listener('SIGNED_IN', session))
}

let calls: string[]
let answer: (path: string, method: string) => Response | Promise<Response>

beforeEach(() => {
  window.scrollTo = vi.fn()
  window.localStorage.clear()
  service.session = null
  service.listeners.clear()
  service.signUp.mockReset()
  service.signIn.mockReset()
  calls = []
  answer = () => json({})
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${path}`)
      return answer(path, method)
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>,
  )
const baseAnswers = (path: string): Response | null => {
  if (path === '/api/dashboard') return json({ full_name: 'Aisha Bello', recommended_track_slug: null, active_track_slug: null, needs_onboarding: false, completed_lessons: 0, next_lesson: null, tracks: [] })
  if (path === '/api/me/learning') return json({ active_track: null, recommended: null })
  if (path === '/api/roadmap') return json({ roadmap: null, defaults: {}, ai_available: true })
  if (path === '/api/matches' || path.startsWith('/api/events') || path.startsWith('/api/chat')) return json([])
  return null
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const submit = () => fireEvent.click(document.querySelector('form button[type=submit]')!)

describe('logging in with a leftover demo copy in the browser', () => {
  it('keeps the real login when the demo copy is ended and its late answer arrives afterwards', async () => {
    window.localStorage.setItem('anfanni-demo', JSON.stringify({ token: 'demo.old', userId: 'd0000000-0000-0000-0000-000000000001', expiresAt: 'x' }))
    let release: () => void = () => undefined
    const late = new Promise<void>((done) => (release = done))
    answer = async (path, method) => {
      if (path === '/api/demo/session' && method === 'GET') {
        await late // the server is slow to say "the demo copy is still alive"
        return json({ active: true })
      }
      if (path === '/api/demo/session') return json({ ended: true })
      if (path === '/api/me') return json(profile)
      return baseAnswers(path) ?? json({})
    }
    service.signIn.mockImplementation(async () => {
      loginAs()
      return { data: { session: REAL }, error: null }
    })
    open('/auth')
    await screen.findByRole('heading', { name: 'Log in', level: 1 })
    type('Email', 'aisha@example.com')
    type('Password', 'correct-horse')
    submit()
    await screen.findByText(/welcome, aisha/i)
    expect(window.localStorage.getItem('anfanni-demo')).toBeNull() // the demo copy was ended first
    await act(async () => release()) // now the old "is it alive?" answer lands
    await new Promise((done) => setTimeout(done, 50))
    expect(screen.getByText(/welcome, aisha/i)).toBeTruthy() // still logged in, still on the dashboard
    expect(screen.queryByRole('heading', { name: 'Log in', level: 1 })).toBeNull()
  })
})

describe('the login form with a leftover demo copy', () => {
  it('keeps what the person already typed when the demo copy is ended in the background', async () => {
    window.localStorage.setItem('anfanni-demo', JSON.stringify({ token: 'demo.old', userId: 'd0000000-0000-0000-0000-000000000001', expiresAt: 'x' }))
    let release: () => void = () => undefined
    const late = new Promise<void>((done) => (release = done))
    answer = async (path, method) => {
      if (path === '/api/demo/session' && method === 'GET') {
        await late
        return json({ active: true })
      }
      if (path === '/api/demo/session') return json({ ended: true })
      return baseAnswers(path) ?? json({})
    }
    open('/auth')
    await screen.findByRole('heading', { name: 'Log in', level: 1 })
    type('Email', 'aisha@example.com')
    await act(async () => release()) // now the app learns the demo is still alive, and ends it
    await waitFor(() => expect(window.localStorage.getItem('anfanni-demo')).toBeNull())
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('aisha@example.com') // the form was not rebuilt (this wiped it once)
  })
})

describe('sign-up', () => {
  it('a late "no profile yet" answer does not overwrite the profile that was just saved', async () => {
    let releaseMe: () => void = () => undefined
    const slowMe = new Promise<void>((done) => (releaseMe = done))
    let saved = false
    answer = async (path, method) => {
      if (path === '/api/me' && method === 'GET') {
        await slowMe // asked before the profile existed, answered after it was saved
        return saved ? json(profile) : json({ detail: 'Profile not found.' }, 404)
      }
      if (path === '/api/me' && method === 'PUT') {
        saved = true
        return json(profile)
      }
      return baseAnswers(path) ?? json({})
    }
    service.signUp.mockImplementation(async () => {
      loginAs()
      return { data: { session: REAL }, error: null }
    })
    open('/auth?mode=signup')
    await screen.findByRole('heading', { name: 'Create your account' })
    type('Email', 'aisha@example.com')
    type('Password', 'correct-horse')
    type('Full name', 'Aisha Bello')
    type('Age range', '18-24')
    type('Highest education', 'ond')
    fireEvent.click(screen.getByLabelText(/privacy notice/i))
    submit()
    await waitFor(() => expect(calls).toContain('PUT /api/me'))
    await act(async () => releaseMe()) // the old 404 lands after the save
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    expect(screen.queryByText(/profile is not saved yet/i)).toBeNull()
  })
})

describe('a logged-in person whose account cannot be shown', () => {
  it('without a saved profile is taken to the profile page to finish it (not left on a dead end)', async () => {
    service.session = REAL
    answer = (path) => (path === '/api/me' ? json({ detail: 'Profile not found.' }, 404) : (baseAnswers(path) ?? json({})))
    open('/dashboard')
    expect((await screen.findAllByText(/your details are not saved yet/i)).length).toBeGreaterThan(0)
    expect(screen.getByLabelText('Full name')).toBeTruthy() // the form to finish them
    expect(screen.queryByRole('heading', { name: 'Log in', level: 1 })).toBeNull()
  })

  it('with a server that cannot be reached shows a clear message with the address, never the login page', async () => {
    service.session = REAL
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    open('/dashboard')
    expect(await screen.findByText(/you are logged in, but we could not load your account/i)).toBeTruthy()
    expect(screen.getByText(/could not reach the server \(.+\)/i).textContent).toMatch(/this website's address/)
    expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Log in', level: 1 })).toBeNull()
  })

  it('with a server error (401 or 500) shows the reason on screen with a Try again button', async () => {
    service.session = REAL
    answer = (path) => (path === '/api/me' ? json({ detail: 'Please log in again.' }, 401) : (baseAnswers(path) ?? json({})))
    open('/dashboard')
    expect(await screen.findByText('Please log in again.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy()
  })
})

describe('when the login service itself fails', () => {
  it('shows a message when the login library cannot be downloaded (log in)', async () => {
    service.signIn.mockRejectedValue(new Error('Failed to load the login service (Failed to fetch dynamically imported module).'))
    open('/auth')
    await screen.findByRole('heading', { name: 'Log in', level: 1 })
    type('Email', 'aisha@example.com')
    type('Password', 'correct-horse')
    submit()
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not reach the login service/i)
    expect((document.querySelector('form button[type=submit]') as HTMLButtonElement).disabled).toBe(false) // the person can try again
  })

  it('shows a message when it cannot be downloaded (sign up)', async () => {
    service.signUp.mockRejectedValue(new Error('Failed to load the login service (network).'))
    open('/auth?mode=signup')
    await screen.findByRole('heading', { name: 'Create your account' })
    type('Email', 'aisha@example.com')
    type('Password', 'correct-horse')
    type('Full name', 'Aisha Bello')
    type('Age range', '18-24')
    type('Highest education', 'ond')
    fireEvent.click(screen.getByLabelText(/privacy notice/i))
    submit()
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not reach the login service/i)
  })

  it('a wrong password says so', async () => {
    service.signIn.mockResolvedValue({ data: { session: null }, error: { code: 'invalid_credentials', message: 'Invalid login credentials' } })
    open('/auth')
    await screen.findByRole('heading', { name: 'Log in', level: 1 })
    type('Email', 'aisha@example.com')
    type('Password', 'wrong-password')
    submit()
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong email or password.')
  })
})
