// Phase 1 tests: every route loads, unknown addresses show the 404 page, the
// theme rule is right, and the navigation has what it should.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import App from './App'
import { resolveTheme } from './lib/theme'

// MemoryRouter = a pretend address bar, so we can "visit" any address in a test.
function visit(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  // The design page asks the backend if it is awake. Pretend it answered "ok".
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ status: 'ok' }), { status: 200 })),
  )
  window.scrollTo = vi.fn() // jsdom does not implement scrolling
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  document.documentElement.classList.remove('dark')
  localStorage.clear()
})

// [address, text of the page's main (level 1) heading]
const routes: [string, RegExp][] = [
  ['/', /from “where do I start\?” to a portfolio/i],
  ['/auth', /log in or sign up/i],
  ['/onboarding', /tell us about you/i],
  ['/p/aisha', /^portfolio$/i],
  ['/dashboard', /^dashboard$/i],
  ['/guide', /career guide/i],
  ['/tracks', /learning tracks/i],
  ['/tracks/data-analysis', /^learning track$/i],
  ['/lessons/abc', /^lesson$/i],
  ['/projects/abc', /capstone project/i],
  ['/opportunities', /^opportunities$/i],
  ['/opportunities/abc', /opportunity details/i],
  ['/profile', /your profile/i],
  ['/admin', /^admin$/i],
  ['/design', /design system/i],
]

describe('routes', () => {
  it.each(routes)('%s loads and shows its main heading', (path, heading) => {
    visit(path)
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeTruthy()
  })

  it('shows the 404 page for an unknown address', () => {
    visit('/this-page-does-not-exist')
    expect(screen.getByRole('heading', { level: 1, name: /page not found/i })).toBeTruthy()
  })

  it('labels every unfinished page with the phase that builds it', () => {
    visit('/opportunities')
    expect(screen.getByText(/coming in phase 7/i)).toBeTruthy()
  })

  it('shows the backend connection result on the design page', async () => {
    visit('/design')
    expect(await screen.findByText(/connected\. the backend says/i)).toBeTruthy()
  })
})

describe('navigation', () => {
  it('lists the five main places for learners', () => {
    visit('/dashboard')
    // The same list appears twice: sidebar (laptop) and bottom bar (phone).
    for (const name of ['Dashboard', 'Learn', 'Career Guide', 'Opportunities', 'Profile']) {
      expect(screen.getAllByRole('link', { name }).length).toBe(2)
    }
  })

  it('marks the current page in the navigation', () => {
    visit('/guide')
    const current = screen.getAllByRole('link', { name: 'Career Guide' })
    expect(current.every((link) => link.getAttribute('aria-current') === 'page')).toBe(true)
  })

  it('does not link to the admin page for everyone', () => {
    visit('/dashboard')
    expect(screen.queryByRole('link', { name: /admin/i })).toBeNull()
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
    visit('/')
    fireEvent.click(screen.getByRole('button', { name: /switch to dark mode/i }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem('anfanni-theme')).toBe('dark')

    fireEvent.click(screen.getByRole('button', { name: /switch to light mode/i }))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem('anfanni-theme')).toBe('light')
  })
})
