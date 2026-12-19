// Phase 16: demo mode. These tests use the REAL login component (AuthProvider), so they check the whole path:
// /demo -> a fresh copy -> the secret kept in the browser -> shown on every request -> banner -> restart -> expiry.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import App from './App'
import { AuthProvider } from './components/AuthProvider'

let realSession: { access_token: string; user: { id: string; email: string } } | null = null
vi.mock('./lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => {
        return { data: { session: realSession } }
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signOut: async () => {
        realSession = null
        return { error: null }
      },
    },
  },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

type Call = { method: string; path: string; auth: string | null; body: Record<string, unknown> | null }
let calls: Call[]
let copies: number
let liveTokens: Set<string>
let startAnswer: () => Response

const demoProfile = (n: number) => ({
  id: `d0000000-0000-0000-0000-00000000000${n}`, email: 'demo@demo.invalid', full_name: 'Aisha (Demo)', username: `aisha-demo-${n}`, whatsapp_number: null, whatsapp_opt_in: false,
  event_alerts_opt_in: false, lga: 'Ilorin West', age_range: '18-24', education_level: 'ond', role: 'learner', is_demo: true, created_at: '2026-12-19T10:00:00Z',
})
const realProfile = { ...demoProfile(0), id: '11111111-1111-1111-1111-111111111111', email: 'aisha@example.com', full_name: 'Aisha Bello', username: 'aisha-bello', is_demo: false }

beforeEach(() => {
  window.scrollTo = vi.fn()
  window.localStorage.clear()
  calls = []
  copies = 0
  realSession = null
  liveTokens = new Set()
  startAnswer = () => {
    copies += 1
    const token = `demo.secret-${copies}`
    liveTokens.add(token)
    return new Response(JSON.stringify({ token, user_id: `d0000000-0000-0000-0000-00000000000${copies}`, expires_at: '2026-12-20T10:00:00Z' }), { status: 200 })
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const headers = (init?.headers ?? {}) as Record<string, string>
      const auth = headers.Authorization ?? null
      const method = init?.method ?? 'GET'
      calls.push({ method, path, auth, body: init?.body ? JSON.parse(String(init.body)) : null })
      if (path === '/api/demo/start') return startAnswer()
      const token = auth?.replace('Bearer ', '') ?? ''
      if (token.startsWith('demo.')) {
        if (!liveTokens.has(token)) return new Response(JSON.stringify({ detail: 'Your demo session has ended. Start the demo again.' }), { status: 401 })
        if (path === '/api/demo/session' && method === 'DELETE') { liveTokens.delete(token); return new Response('{"ended":true}', { status: 200 }) }
        if (path === '/api/demo/session') return new Response('{"active":true,"expires_at":"2026-12-20T10:00:00Z"}', { status: 200 })
        if (path === '/api/me') return new Response(JSON.stringify(demoProfile(Number(token.split('-')[1]))), { status: 200 })
      }
      if (token === 'real-token' && path === '/api/me') return new Response(JSON.stringify(realProfile), { status: 200 })
      if (path === '/api/dashboard') {
        return new Response(JSON.stringify({ full_name: 'Aisha', recommended_track_slug: null, needs_onboarding: false, completed_lessons: 1, next_lesson: null, tracks: [] }), { status: 200 })
      }
      if (path === '/api/tracks') return new Response('[]', { status: 200 })
      if (path.startsWith('/api/chat')) return new Response('[]', { status: 200 })
      if (path === '/api/matches' || path.startsWith('/api/events') || path.startsWith('/api/roadmap')) return new Response(path.startsWith('/api/roadmap') ? '{"roadmap":null,"defaults":{},"ai_available":true}' : '[]', { status: 200 })
      return new Response('{}', { status: 200 })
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
const note = () => JSON.parse(window.localStorage.getItem('anfanni-demo') ?? 'null') as { token: string; userId: string } | null
const starts = () => calls.filter((c) => c.path === '/api/demo/start')
const bannerText = /you.re viewing a demo account/i

describe('the landing page', () => {
  it('has a "Try the demo" button next to the sign-up button', async () => {
    open('/')
    const demo = await screen.findByRole('link', { name: /try the demo — no sign-up/i })
    expect(demo.getAttribute('href')).toBe('/demo')
    expect(screen.getAllByRole('link', { name: /create a free account/i })[0].getAttribute('href')).toBe('/auth?mode=signup')
    expect(screen.queryByText(bannerText)).toBeNull() // no banner for a visitor who is not in the demo
  })
})

describe('opening /demo', () => {
  it('logs in with no credentials, keeps the secret in the browser and lands on the dashboard with the banner', async () => {
    open('/demo')
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    expect(starts()).toHaveLength(1)
    expect(starts()[0].auth).toBeNull() // nothing was needed to start
    expect(note()?.token).toBe('demo.secret-1')
    expect(await screen.findByText(bannerText)).toBeTruthy()
    // from now on every request shows the demo secret
    await waitFor(() => expect(calls.some((c) => c.path === '/api/me' && c.auth === 'Bearer demo.secret-1')).toBe(true))
  })

  it('returning in the same browser continues the same copy and does not make a new one', async () => {
    window.localStorage.setItem('anfanni-demo', JSON.stringify({ token: 'demo.secret-1', userId: 'd0000000-0000-0000-0000-000000000001', expiresAt: 'x' }))
    liveTokens.add('demo.secret-1')
    copies = 1
    open('/demo')
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    expect(starts()).toHaveLength(0)
    expect(note()?.token).toBe('demo.secret-1')
  })

  it('opening a members page straight away also works for a returning demo visitor', async () => {
    window.localStorage.setItem('anfanni-demo', JSON.stringify({ token: 'demo.secret-1', userId: 'd0000000-0000-0000-0000-000000000001', expiresAt: 'x' }))
    liveTokens.add('demo.secret-1')
    open('/dashboard')
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    expect(starts()).toHaveLength(0)
  })

  it('an expired copy quietly becomes a fresh one instead of showing a login page', async () => {
    window.localStorage.setItem('anfanni-demo', JSON.stringify({ token: 'demo.secret-9', userId: 'd0000000-0000-0000-0000-000000000009', expiresAt: 'x' })) // not in liveTokens: deleted
    open('/dashboard')
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    expect(starts()).toHaveLength(1)
    expect(note()?.token).toBe('demo.secret-1')
    expect(screen.queryByRole('heading', { name: /^log in$/i })).toBeNull()
  })

  it('two different browsers (two starts) get different copies', async () => {
    open('/demo')
    await screen.findByText(/welcome, aisha/i)
    const first = note()!.token
    cleanup()
    window.localStorage.clear() // another browser
    open('/demo')
    await screen.findByText(/welcome, aisha/i)
    expect(note()!.token).not.toBe(first)
    expect(starts()).toHaveLength(2)
  })

  it('shows a friendly message and a retry button when the demo is busy', async () => {
    startAnswer = () => new Response(JSON.stringify({ detail: 'The demo is very busy right now. Please try again in a few minutes.' }), { status: 503 })
    open('/demo')
    expect(await screen.findByText(/very busy right now/i)).toBeTruthy()
    startAnswer = () => {
      copies += 1
      liveTokens.add('demo.secret-1')
      return new Response(JSON.stringify({ token: 'demo.secret-1', user_id: 'd0000000-0000-0000-0000-000000000001', expires_at: 'x' }), { status: 200 })
    }
    fireEvent.click(screen.getByRole('button', { name: /try again/i }))
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
  })

  it('a logged-in real learner is asked to log out first, and nothing is created', async () => {
    realSession = { access_token: 'real-token', user: { id: realProfile.id, email: realProfile.email } }
    open('/demo')
    expect(await screen.findByRole('button', { name: /log out and try the demo/i })).toBeTruthy()
    expect(starts()).toHaveLength(0)
    expect(screen.queryByText(bannerText)).toBeNull()
  })
})

describe('the demo banner', () => {
  it('says what it is, links to sign-up, and is on every kind of page', async () => {
    open('/demo')
    await screen.findByText(/welcome, aisha/i)
    expect(screen.getByRole('link', { name: /create your own free account/i }).getAttribute('href')).toBe('/auth?mode=signup')
    fireEvent.click(screen.getAllByRole('link', { name: 'Opportunities' })[0])
    expect(await screen.findByText(bannerText)).toBeTruthy() // another page of the learner frame
    cleanup()
    open('/') // the public frame
    expect(await screen.findByText(bannerText)).toBeTruthy()
  })

  it('"Restart demo" deletes the old copy, starts a fresh one and goes to the dashboard', async () => {
    open('/demo')
    await screen.findByText(bannerText)
    fireEvent.click(screen.getByRole('button', { name: /restart demo/i }))
    await waitFor(() => expect(note()?.token).toBe('demo.secret-2'))
    expect(starts()[1].body).toEqual({ restart_token: 'demo.secret-1' })
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    await waitFor(() => expect(calls.some((c) => c.path === '/api/me' && c.auth === 'Bearer demo.secret-2')).toBe(true))
  })

  it('"Create your own free account" ends the demo copy and opens the sign-up form', async () => {
    open('/demo')
    await screen.findByText(bannerText)
    fireEvent.click(screen.getByRole('link', { name: /create your own free account/i }))
    expect(await screen.findByRole('heading', { name: /create your account/i })).toBeTruthy()
    await waitFor(() => expect(note()).toBeNull())
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/demo/session')).toBe(true)
    expect(screen.queryByText(bannerText)).toBeNull()
  })

  it('opening the login page during a demo lets you log in for real (the demo is ended, not in the way)', async () => {
    open('/demo')
    await screen.findByText(bannerText)
    cleanup()
    open('/auth')
    expect(await screen.findByRole('heading', { name: /^log in$/i })).toBeTruthy()
    await waitFor(() => expect(note()).toBeNull())
  })

  it('"End the demo" on the profile page logs the demo out', async () => {
    open('/demo')
    await screen.findByText(/welcome, aisha/i)
    fireEvent.click(screen.getAllByRole('link', { name: 'Your profile' })[0])
    expect(await screen.findByText(/demo account. It does not keep a phone number/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /end the demo/i }))
    await waitFor(() => expect(note()).toBeNull())
  })
})

describe('real accounts and normal login are unaffected', () => {
  it('a real login shows no banner, never touches the demo routes and sends the real token', async () => {
    realSession = { access_token: 'real-token', user: { id: realProfile.id, email: realProfile.email } }
    open('/dashboard')
    expect(await screen.findByText(/welcome, aisha/i)).toBeTruthy()
    expect(screen.queryByText(bannerText)).toBeNull()
    expect(calls.some((c) => c.path.startsWith('/api/demo'))).toBe(false)
    expect(calls.some((c) => c.path === '/api/me' && c.auth === 'Bearer real-token')).toBe(true)
    expect(note()).toBeNull()
  })

  it('a visitor on a members page is still sent to the normal login page', async () => {
    open('/dashboard')
    expect(await screen.findByRole('heading', { name: /^log in$/i })).toBeTruthy()
    expect(starts()).toHaveLength(0)
  })

  it('a real learner who logs out does not touch any demo copy', async () => {
    realSession = { access_token: 'real-token', user: { id: realProfile.id, email: realProfile.email } }
    open('/profile')
    fireEvent.click(await screen.findByRole('button', { name: /^log out$/i }))
    await waitFor(() => expect(realSession).toBeNull())
    expect(calls.some((c) => c.path.startsWith('/api/demo'))).toBe(false)
  })
})
