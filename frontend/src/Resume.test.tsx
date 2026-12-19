// Phase 21, Part 3: "Start learning" is saved on the server; the learner continues where they stopped; the video position is saved.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'
import { SAVE_EVERY_MS, saving } from './lib/videoPosition'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

type Call = { method: string; path: string; body: Record<string, unknown> | null; keepalive: boolean }
let calls: Call[]
let active: { slug: string; title: string; level: string } | null
let position: number
let doneCount: number

const DA = { slug: 'data-analysis', title: 'Data Analysis', level: 'Beginner' }
const AI = { slug: 'ai-engineering', title: 'AI Engineering', level: 'Intermediate' }
const chapters = (done: number) => Array.from({ length: 40 }, (_, i) => ({ id: `c${i + 1}`, position: i + 1, title: `Part ${i + 1}`, start_seconds: i * 600, summary: null, done: i < done }))

const learningAnswer = () =>
  active
    ? {
        active_track: active, recommended: null,
        chapters: { done: doneCount, total: 40, percent: Math.round((100 * doneCount) / 40), needed: 32, enough: doneCount >= 32, next: { id: `c${doneCount + 1}`, position: doneCount + 1, title: `Part ${doneCount + 1}`, start_seconds: doneCount * 600 }, video_id: 'v1', position_seconds: position },
        quizzes: { passed: 0, total: 3 }, lessons: { done: 0, total: 3, next: null },
      }
    : { active_track: null, recommended: { slug: 'data-analysis', title: 'Data Analysis' } }

beforeEach(() => {
  window.scrollTo = vi.fn()
  calls = []
  active = null
  position = 0
  doneCount = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      calls.push({ method, path, body, keepalive: Boolean((init as { keepalive?: boolean } | undefined)?.keepalive) })
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
      if (path === '/api/me/learning') return json(learningAnswer())
      if (path === '/api/me/active-track' && method === 'PUT') {
        const wanted = body?.slug === 'ai-engineering' ? AI : DA
        if (active && active.slug !== wanted.slug && !body?.confirm_switch) return json({ detail: 'You are already following another track. Confirm to switch.' }, 409)
        active = wanted
        doneCount = 0
        return json(learningAnswer())
      }
      if (path === '/api/videos/v1/position' && method === 'PUT') {
        position = Number(body?.seconds)
        return json({ saved: true })
      }
      if (path.startsWith('/api/tracks/') && path.endsWith('/course')) {
        return json({
          track: { slug: 'data-analysis', title: 'Data Analysis' }, go_deeper: [],
          progress: { done: doneCount, total: 40, percent: 0, complete: false, continue_from: null, next: { id: `c${doneCount + 1}`, position: doneCount + 1, title: `Part ${doneCount + 1}`, start_seconds: doneCount * 600 }, needed_for_certificate: 32 },
          videos: [{ id: 'v1', kind: 'main', youtube_id: 'PSNXoAs2FtQ', title: 'Data Analyst Bootcamp', creator: 'freeCodeCamp.org', embeddable: true, watch_url: 'https://www.youtube.com/watch?v=PSNXoAs2FtQ', position_seconds: position, chapters: chapters(doneCount) }],
        })
      }
      if (path.startsWith('/api/tracks/') && path.endsWith('/certificate')) return json({ items: [], eligible: false, certificate: null, profile_name: 'Aisha Bello' })
      if (path === '/api/tracks') return json([{ slug: 'data-analysis', title: 'Data Analysis', level: 'Beginner', summary: 'Learn data.', device_needed: 'Phone', skills_taught: [], module_count: 1, lesson_count: 3 }, { slug: 'ai-engineering', title: 'AI Engineering', level: 'Intermediate', summary: 'Build with LLMs.', device_needed: 'Laptop', skills_taught: [], module_count: 1, lesson_count: 3 }])
      if (path.startsWith('/api/tracks/')) {
        const slug = path.split('/')[3]
        return json({ slug, title: slug === 'ai-engineering' ? 'AI Engineering' : 'Data Analysis', level: 'Beginner', summary: 'S', who_its_for: 'W', device_needed: 'Phone', skills_taught: [], tools: [], modules: [], lesson_count: 3, completed_count: 0, projects: [], next_lesson_id: null })
      }
      if (path === '/api/dashboard') return json({ full_name: 'Aisha Bello', recommended_track_slug: null, active_track_slug: active?.slug ?? null, needs_onboarding: false, completed_lessons: 0, next_lesson: null, tracks: active ? [{ slug: active.slug, title: active.title, lesson_count: 3, completed_count: 0, recommended: false, active: true }] : [] })
      if (path.startsWith('/api/chat')) return json([])
      return json({})
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  saving.everyMs = SAVE_EVERY_MS
})

const open = (path: string) => renderApp(path, loggedInAs(learner))
const puts = (path: string) => calls.filter((c) => c.method === 'PUT' && c.path === path)

describe('"Start learning" is saved on the server', () => {
  it('a learner with no active track sees Start learning, and pressing it saves the track at once', async () => {
    open('/tracks/data-analysis')
    fireEvent.click(await screen.findByRole('button', { name: 'Start learning' }))
    await waitFor(() => expect(puts('/api/me/active-track')).toHaveLength(1))
    expect(puts('/api/me/active-track')[0].body).toEqual({ slug: 'data-analysis', confirm_switch: false })
    expect(await screen.findByRole('link', { name: 'Continue learning' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Start learning' })).toBeNull() // never again for the track they follow
  })

  it('never shows "Start learning" for the active track, even after coming back to the page', async () => {
    active = DA
    open('/tracks/data-analysis')
    expect(await screen.findByRole('link', { name: 'Continue learning' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /start learning/i })).toBeNull()
  })

  it('shows Continue learning with the chapter, on the Learn page, the dashboard and the track page', async () => {
    active = DA
    doneCount = 35
    position = 21_000
    for (const path of ['/tracks', '/dashboard']) {
      open(path)
      expect((await screen.findByTestId('continue-text')).textContent).toBe('Continue learning: Data Analysis — Chapter 36: Part 36')
      cleanup()
    }
    open('/tracks/data-analysis')
    expect((await screen.findByTestId('course-continue')).textContent).toBe('Continue learning: Data Analysis — Chapter 36: Part 36')
  })

  it('the Learn page explains that other tracks are only for browsing', async () => {
    active = DA
    open('/tracks')
    expect(await screen.findByText(/you follow one track at a time/i)).toBeTruthy()
  })

  it('a learner without an active track is asked to choose one on the dashboard', async () => {
    open('/dashboard')
    expect(await screen.findByText('Choose your track')).toBeTruthy()
    expect(screen.getByRole('link', { name: /see data analysis/i }).getAttribute('href')).toBe('/tracks/data-analysis')
  })
})

describe('the video resumes where it stopped', () => {
  it('Resume starts the player at the saved position', async () => {
    active = DA
    doneCount = 35
    position = 21_075 // 5:51:15
    open('/tracks/data-analysis')
    fireEvent.click(await screen.findByRole('button', { name: /resume the video at 5:51:15/i }))
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=21075')
  })

  it('pressing the picture also resumes from the saved position', async () => {
    active = DA
    position = 754
    open('/tracks/data-analysis')
    fireEvent.click(await screen.findByRole('button', { name: /play data analyst bootcamp/i }))
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=754')
  })

  it('with nothing saved yet it starts at the chapter', async () => {
    active = DA
    doneCount = 2
    open('/tracks/data-analysis')
    fireEvent.click(await screen.findByRole('button', { name: /start chapter 3/i }))
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=1200')
  })

  function report(seconds: number) {
    const frame = document.querySelector('iframe')!
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: seconds } }), origin: 'https://www.youtube-nocookie.com', source: frame.contentWindow }))
    })
  }

  async function playAndReport(seconds: number) {
    const play = screen.queryByRole('button', { name: /play data analyst bootcamp/i }) ?? (await screen.findByRole('button', { name: /play data analyst bootcamp/i }).catch(() => null))
    if (play) fireEvent.click(play)
    const frame = document.querySelector('iframe')!
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: seconds } }), origin: 'https://www.youtube-nocookie.com', source: frame.contentWindow }))
    })
  }

  it('saves the position on a timer (every 15 seconds in real life), not on every tick of the player', async () => {
    active = DA
    expect(SAVE_EVERY_MS).toBe(15_000)
    saving.everyMs = 60
    open('/tracks/data-analysis')
    await playAndReport(10)
    report(20)
    report(61.5) // three ticks in a row...
    await waitFor(() => expect(puts('/api/videos/v1/position')).toHaveLength(1)) // ...are saved as ONE request, with the latest time
    expect(puts('/api/videos/v1/position')[0].body).toEqual({ seconds: 61.5 })
    await new Promise((done) => setTimeout(done, 250)) // the position did not change: nothing new to save
    expect(puts('/api/videos/v1/position')).toHaveLength(1)
    report(90)
    await waitFor(() => expect(puts('/api/videos/v1/position')).toHaveLength(2))
    expect(puts('/api/videos/v1/position')[1].body).toEqual({ seconds: 90 })
  })

  it('saves once more, with keepalive, when the learner leaves the page', async () => {
    active = DA
    const view = open('/tracks/data-analysis')
    await playAndReport(300)
    view.unmount()
    await waitFor(() => expect(puts('/api/videos/v1/position')).toHaveLength(1))
    expect(puts('/api/videos/v1/position')[0]).toMatchObject({ body: { seconds: 300 }, keepalive: true })
  })

  it('also saves when the browser tab is hidden (a phone switching apps)', async () => {
    active = DA
    open('/tracks/data-analysis')
    await playAndReport(120)
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(puts('/api/videos/v1/position')).toHaveLength(1))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  })

  it('does not save a position for a visitor', async () => {
    renderApp('/tracks/data-analysis')
    await screen.findByRole('button', { name: /play data analyst bootcamp/i })
    expect(calls.some((c) => c.path.includes('/position'))).toBe(false)
  })
})

describe('changing track', () => {
  it('asks before switching, keeps the old track if the learner cancels, and saves the switch when they agree', async () => {
    active = DA
    open('/tracks/ai-engineering')
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to this track' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toMatch(/your progress in data analysis is saved but hidden/i)
    expect(dialog.textContent).toMatch(/exactly where you stopped/i)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(active?.slug).toBe('data-analysis')
    fireEvent.click(screen.getByRole('button', { name: 'Switch to this track' }))
    fireEvent.click(await screen.findByRole('button', { name: /yes, switch to ai engineering/i }))
    await waitFor(() => expect(active?.slug).toBe('ai-engineering'))
    expect(puts('/api/me/active-track').map((c) => c.body?.confirm_switch)).toEqual([false, false, true])
  })
})

describe('one track at a time (Phase 21, Part 1)', () => {
  it('another track is a preview: no player, chapters, certificate, progress or checklist', async () => {
    active = DA
    open('/tracks/ai-engineering')
    expect((await screen.findByTestId('preview-notice')).textContent).toMatch(/you follow data analysis\. this is a preview of ai engineering/i)
    expect(screen.getByRole('button', { name: 'Switch to this track' })).toBeTruthy()
    expect(screen.queryByTestId('course-continue')).toBeNull()
    expect(document.querySelector('iframe')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Your certificate' })).toBeNull()
    expect(screen.queryByText(/your progress/i)).toBeNull()
    expect(screen.queryByRole('heading', { name: /portfolio checklist/i })).toBeNull()
    expect(calls.some((c) => c.path.includes('/course') || c.path.includes('/certificate'))).toBe(false) // not even asked for
  })

  it('the track you follow shows the full course, with no preview notice', async () => {
    active = DA
    open('/tracks/data-analysis')
    expect(await screen.findByTestId('course-continue')).toBeTruthy()
    expect(screen.queryByTestId('preview-notice')).toBeNull()
  })

  it('a learner with no track yet can look at any track in full and start it', async () => {
    open('/tracks/ai-engineering')
    expect(await screen.findByRole('button', { name: 'Start learning' })).toBeTruthy()
    expect(screen.queryByTestId('preview-notice')).toBeNull()
  })

  it('after switching, the new track shows its own course and the old one becomes a preview', async () => {
    active = DA
    open('/tracks/ai-engineering')
    fireEvent.click(await screen.findByRole('button', { name: 'Switch to this track' }))
    fireEvent.click(await screen.findByRole('button', { name: /yes, switch to ai engineering/i }))
    await waitFor(() => expect(screen.queryByTestId('preview-notice')).toBeNull())
    expect(await screen.findByRole('link', { name: 'Continue learning' })).toBeTruthy()
    cleanup()
    open('/tracks/data-analysis')
    expect((await screen.findByTestId('preview-notice')).textContent).toMatch(/you follow ai engineering/i)
  })

  it('"Change track" is one press away from the dashboard and the Learn page, and the Learn page marks your track', async () => {
    active = DA
    open('/dashboard')
    expect((await screen.findByRole('link', { name: 'Change track' })).getAttribute('href')).toBe('/tracks')
    cleanup()
    open('/tracks')
    expect(await screen.findByText('Your track')).toBeTruthy()
    expect(screen.getAllByText('Your track')).toHaveLength(1)
  })
})
