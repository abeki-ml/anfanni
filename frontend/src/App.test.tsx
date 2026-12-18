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

beforeEach(() => {
  adminAnswer = 200
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/api/admin/check')) {
        return adminAnswer === 200
          ? new Response(JSON.stringify({ ok: true }), { status: 200 })
          : new Response(JSON.stringify({ detail: 'Not allowed.' }), { status: adminAnswer })
      }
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

const heading = (name: RegExp) => screen.getByRole('heading', { level: 1, name })

// [address, text of the page's main (level 1) heading]
const openPages: [string, RegExp][] = [
  ['/', /from “where do I start\?” to a portfolio/i],
  ['/auth', /^log in$/i],
  ['/auth?mode=signup', /create your account/i],
  ['/privacy', /privacy notice/i],
  ['/onboarding', /tell us about you/i],
  ['/p/aisha', /^portfolio$/i],
  ['/tracks', /learning tracks/i],
  ['/tracks/data-analysis', /^learning track$/i],
  ['/opportunities', /^opportunities$/i],
  ['/opportunities/abc', /opportunity details/i],
  ['/design', /design system/i],
]

const membersPages: [string, RegExp][] = [
  ['/dashboard', /^dashboard$/i],
  ['/guide', /career guide/i],
  ['/lessons/abc', /^lesson$/i],
  ['/projects/abc', /capstone project/i],
  ['/profile', /your profile/i],
  ['/admin', /^admin$/i],
]

describe('routes', () => {
  it.each(openPages)('%s loads for a visitor who is not logged in', (path, expected) => {
    renderApp(path)
    expect(heading(expected)).toBeTruthy()
  })

  it.each(membersPages)('%s loads for a logged-in learner', (path, expected) => {
    renderApp(path, loggedInAs(learner))
    expect(heading(expected)).toBeTruthy()
  })

  it.each(membersPages)('%s sends a visitor who is not logged in to the login page', (path) => {
    renderApp(path)
    expect(heading(/^log in$/i)).toBeTruthy()
  })

  it('waits for the saved login to be checked before deciding', () => {
    renderApp('/dashboard', { loading: true })
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.queryByRole('heading', { level: 1, name: /^log in$/i })).toBeNull()
  })

  it('shows the 404 page for an unknown address', () => {
    renderApp('/this-page-does-not-exist')
    expect(heading(/page not found/i)).toBeTruthy()
  })

  it('labels every unfinished page with the phase that builds it', () => {
    renderApp('/opportunities')
    expect(screen.getByText(/coming in phase 7/i)).toBeTruthy()
  })

  it('shows the backend connection result on the design page', async () => {
    renderApp('/design')
    expect(await screen.findByText(/connected\. the backend says/i)).toBeTruthy()
  })

  it('greets the learner by name on the dashboard', () => {
    renderApp('/dashboard', loggedInAs(learner))
    expect(screen.getByText('Welcome, Aisha Bello.')).toBeTruthy()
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
    expect(await screen.findByText(/you are signed in as an admin/i)).toBeTruthy()
  })

  it('shows "Not allowed" when the server says 403, even if the menu was edited', async () => {
    adminAnswer = 403
    renderApp('/admin', loggedInAs(learner))
    expect(await screen.findByText(/not allowed/i)).toBeTruthy()
    expect(screen.queryByText(/you are signed in as an admin/i)).toBeNull()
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
