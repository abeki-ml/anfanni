// Speed tests: remembered answers, getting ready before a click, instant feedback, and the on-demand login library.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { learner, loggedInAs, renderApp } from './test-utils'
import { forgetEverything, prefetchLoad, useLoad, FRESH_MS, cacheKeyFor } from './lib/useLoad'
import { prefetchPath, setLoggedIn, startPrefetching } from './lib/prefetch'
import { withStepDone } from './lib/roadmap'
import type { Roadmap } from './lib/api'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

beforeEach(() => {
  forgetEverything()
  window.scrollTo = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

// A page that shows what useLoad gives it.
function Probe({ load, name }: { load: () => Promise<string>; name?: string }) {
  const page = useLoad(load, ['x'], name ? { cache: name } : undefined)
  if (page.status === 'loading') return <p>loading</p>
  if (page.status === 'error') return <p>error: {page.message}</p>
  return (
    <div>
      <p>data: {page.data}</p>
      <button onClick={page.reload}>reload</button>
    </div>
  )
}

describe('remembered answers (useLoad with a cache name)', () => {
  it('shows the remembered answer at once on the next visit, then swaps in the fresh one', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('old').mockResolvedValueOnce('new')
    const first = render(<Probe load={load} name="t" />)
    expect(await screen.findByText('data: old')).toBeTruthy()
    first.unmount()

    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + FRESH_MS + 1000) // the remembered answer is now older than 15 seconds
    render(<Probe load={load} name="t" />)
    expect(screen.getByText('data: old')).toBeTruthy() // no spinner: the old answer is there on the very first paint
    vi.useRealTimers()
    expect(await screen.findByText('data: new')).toBeTruthy() // and the fresh one replaces it
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not ask the server again while the remembered answer is still fresh', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValue('same')
    render(<Probe load={load} name="t" />).unmount()
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    render(<Probe load={load} name="t" />)
    expect(await screen.findByText('data: same')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('two pages asking the same question at the same moment cause one trip to the server', async () => {
    let finish: (value: string) => void = () => undefined
    const load = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)))
    render(
      <>
        <Probe load={load} name="t" />
        <Probe load={load} name="t" />
      </>,
    )
    expect(load).toHaveBeenCalledTimes(1)
    await act(async () => finish('shared'))
    expect(await screen.findAllByText('data: shared')).toHaveLength(2)
  })

  it('a different question gets its own answer', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValue('A')
    function Two({ id }: { id: string }) {
      const page = useLoad(() => Promise.resolve(`answer ${id}`), [id], { cache: 'two' })
      return <p>{page.status === 'ready' ? page.data : 'loading'}</p>
    }
    const view = render(<Two id="1" />)
    expect(await screen.findByText('answer 1')).toBeTruthy()
    view.rerender(<Two id="2" />)
    expect(screen.getByText('loading')).toBeTruthy() // nothing remembered for id 2, so no wrong answer is shown
    expect(await screen.findByText('answer 2')).toBeTruthy()
    expect(load).not.toHaveBeenCalled()
  })

  it('keeps showing the remembered answer if the refresh fails, instead of an error screen', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('kept').mockRejectedValueOnce(new Error('offline'))
    render(<Probe load={load} name="t" />)
    expect(await screen.findByText('data: kept')).toBeTruthy()
    fireEvent.click(screen.getByText('reload')) // "try again" forces a trip to the server, which now fails
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(screen.getByText('data: kept')).toBeTruthy()
    expect(screen.queryByText(/error/)).toBeNull()
  })

  it('still shows an error when there is nothing remembered to show', async () => {
    render(<Probe load={() => Promise.reject(new Error('offline'))} name="t" />)
    expect(await screen.findByText('error: offline')).toBeTruthy()
  })

  it('forgetEverything makes the next visit ask the server', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('one').mockResolvedValueOnce('two')
    render(<Probe load={load} name="t" />).unmount()
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    forgetEverything()
    render(<Probe load={load} name="t" />)
    expect(screen.getByText('loading')).toBeTruthy() // nothing remembered
    expect(await screen.findByText('data: two')).toBeTruthy()
  })

  it('without a cache name it behaves exactly as before (always asks, never remembers)', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('a').mockResolvedValueOnce('b')
    render(<Probe load={load} />).unmount()
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    render(<Probe load={load} />)
    expect(screen.getByText('loading')).toBeTruthy()
    expect(await screen.findByText('data: b')).toBeTruthy()
  })

  it('prefetchLoad fills the memory so the page opens without a spinner', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValue('ready early')
    prefetchLoad('t', ['x'], load)
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    render(<Probe load={load} name="t" />)
    expect(screen.getByText('data: ready early')).toBeTruthy()
    expect(cacheKeyFor('t', ['x'])).toBe('t:["x"]')
    prefetchLoad('t', ['x'], load) // already fresh: no second trip
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a failed guess is ignored', async () => {
    expect(() => prefetchLoad('t', ['y'], () => Promise.reject(new Error('nope')))).not.toThrow()
    await act(async () => undefined)
  })
})

describe('the whole app remembers pages and forgets after a save', () => {
  function backend(counts: Record<string, number>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = url.replace(/^https?:\/\/[^/]+/, '')
        counts[path] = (counts[path] ?? 0) + 1
        if ((init?.method ?? 'GET') !== 'GET') return json({ ok: true })
        if (path === '/api/tracks') return json([{ slug: 'a', title: 'Track A', level: 'Beginner', summary: 's', who_its_for: 'x', device_needed: 'A phone is enough', module_count: 1, lesson_count: 1, estimated_hours: 1 }])
        return json({})
      }),
    )
  }

  it('going back to Learn shows the tracks instantly without asking the server again', async () => {
    const counts: Record<string, number> = {}
    backend(counts)
    const view = renderApp('/tracks')
    expect(await screen.findByText('Track A')).toBeTruthy()
    view.unmount()
    renderApp('/tracks')
    expect(screen.getByText('Track A')).toBeTruthy() // on the very first paint
    expect(counts['/api/tracks']).toBe(1)
  })

  it('shows a card-shaped skeleton while the tracks are loading', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)))
    renderApp('/tracks')
    const status = screen.getAllByRole('status').find((el) => el.getAttribute('aria-busy') === 'true')
    expect(status).toBeTruthy()
    expect(status!.querySelectorAll('[aria-hidden="true"].animate-pulse').length).toBeGreaterThan(10) // six cards of grey bars
  })

  it('the menu stays on screen while a page downloads', async () => {
    backend({})
    renderApp('/tracks')
    expect(screen.getAllByRole('link', { name: 'Learn' }).length).toBeGreaterThan(0) // the frame is there at once
    expect(await screen.findByText('Track A')).toBeTruthy()
  })

  it('a successful save forgets what was remembered', async () => {
    const counts: Record<string, number> = {}
    backend(counts)
    const view = renderApp('/tracks')
    await screen.findByText('Track A')
    view.unmount()
    const { saveMe } = await import('./lib/api')
    await saveMe({ full_name: 'A', whatsapp_number: null, whatsapp_opt_in: false, event_alerts_opt_in: false, lga: null, age_range: '18-24', education_level: 'ond', privacy_consent: true })
    renderApp('/tracks')
    expect(screen.queryByText('Track A')).toBeNull() // forgotten: shows the loading skeleton, then asks again
    await screen.findByText('Track A')
    expect(counts['/api/tracks']).toBe(2)
  })
})

describe('getting ready before the click', () => {
  function watch() {
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        asked.push(url.replace(/^https?:\/\/[^/]+/, ''))
        return json([])
      }),
    )
    return asked
  }

  it('hovering a link to a track downloads that track in advance', async () => {
    const asked = watch()
    setLoggedIn(false)
    prefetchPath('/tracks/ai-engineering')
    await waitFor(() => expect(asked).toContain('/api/tracks/ai-engineering'))
  })

  it('prefetches the list of tracks and the opportunities page data', async () => {
    const asked = watch()
    prefetchPath('/tracks')
    prefetchPath('/opportunities')
    prefetchPath('/opportunities?tab=events')
    await waitFor(() => expect(asked).toEqual(expect.arrayContaining(['/api/tracks', '/api/opportunities', '/api/events', '/api/communities'])))
  })

  it('does not ask for login-only data when nobody is logged in, and does when someone is', async () => {
    const asked = watch()
    setLoggedIn(false)
    prefetchPath('/lessons/abc')
    prefetchPath('/dashboard')
    await act(async () => undefined)
    expect(asked.filter((a) => a.startsWith('/api/lessons') || a === '/api/dashboard' || a === '/api/matches')).toEqual([])
    setLoggedIn(true)
    prefetchPath('/lessons/def')
    prefetchPath('/dashboard?again')
    await waitFor(() => expect(asked).toEqual(expect.arrayContaining(['/api/lessons/def', '/api/dashboard', '/api/matches', '/api/roadmap'])))
    setLoggedIn(false)
  })

  it('ignores links to other websites, and asks about the same link only once in a while', async () => {
    const asked = watch()
    prefetchPath('https://example.com/tracks')
    prefetchPath('/tracks/same-one')
    prefetchPath('/tracks/same-one')
    prefetchPath('/tracks/same-one')
    await waitFor(() => expect(asked.filter((a) => a === '/api/tracks/same-one')).toHaveLength(1))
    expect(asked.some((a) => a.includes('example.com'))).toBe(false)
  })

  it('one listener on the page handles every link: a finger or the mouse over a link starts the download', async () => {
    const asked = watch()
    const stop = startPrefetching()
    const link = document.createElement('a')
    link.setAttribute('href', '/tracks/data-analysis')
    link.innerHTML = '<span>Data Analysis</span>'
    document.body.append(link)
    link.querySelector('span')!.dispatchEvent(new Event('pointerover', { bubbles: true }))
    await waitFor(() => expect(asked).toContain('/api/tracks/data-analysis'))
    const before = asked.length
    link.setAttribute('href', '#top') // links that only move within the page are ignored
    link.dispatchEvent(new Event('touchstart', { bubbles: true }))
    expect(asked.length).toBe(before)
    stop()
    link.remove()
  })
})

describe('instant feedback: the roadmap tick', () => {
  const base: Roadmap = {
    title: 't', summary: 's', total_weeks: 2, goal: 'g', hours_per_week: 5, device_access: 'phone_only', skills: [],
    stages: [
      {
        id: 's1', title: 'Stage', start_week: 1, end_week: 2, focus: 'f',
        topics: [{ id: 't1', text: 'Topic', done: false }],
        lessons: [{ id: 'l1', lesson_id: 'x', title: 'Lesson', done: false, completed: false }],
        practice: [{ id: 'p1', text: 'Practice', done: true }],
      },
    ],
    project: { id: 'project', title: 'P', description: 'd', deliverables: [], done: false },
    progress: { done: 1, total: 4 },
  }

  it('withStepDone ticks and unticks one step and keeps the count right', () => {
    const ticked = withStepDone(base, 't1', true)
    expect(ticked.stages[0].topics[0].done).toBe(true)
    expect(ticked.progress).toEqual({ done: 2, total: 4 })
    expect(withStepDone(ticked, 't1', false).progress.done).toBe(1)
    expect(withStepDone(base, 'project', true).project.done).toBe(true)
    expect(withStepDone(base, 'p1', false).progress.done).toBe(0)
    expect(withStepDone(base, 'p1', true)).toEqual(base) // already ticked: nothing changes
    expect(withStepDone(base, 'nope', true).progress.done).toBe(1) // an unknown step changes nothing
    expect(base.stages[0].topics[0].done).toBe(false) // the original is never changed
  })

  it('shows the tick before the server has answered, and puts it back if saving fails', async () => {
    let answer: (response: Response) => void = () => undefined
    let saving = false
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        if ((init?.method ?? 'GET') === 'PATCH') {
          saving = true
          return new Promise<Response>((resolve) => (answer = resolve))
        }
        if (url.includes('/api/roadmap')) return Promise.resolve(json({ roadmap: base, defaults: { skills: [], hours_per_week: 5, device_access: 'phone_only' }, ai_available: true }))
        return Promise.resolve(json({}))
      }),
    )
    renderApp('/roadmap', loggedInAs(learner))
    const box = (await screen.findByRole('checkbox', { name: 'Topic' })) as HTMLInputElement
    fireEvent.click(box)
    expect((screen.getByRole('checkbox', { name: 'Topic' }) as HTMLInputElement).checked).toBe(true) // at once: the server has not answered
    await waitFor(() => expect(saving).toBe(true)) // the request is on its way; the server has not answered
    await act(async () => answer(json({ detail: 'Could not save.' }, 500)))
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Topic' }) as HTMLInputElement).checked).toBe(false))
    expect(await screen.findByText(/could not save/i)).toBeTruthy()
  })
})
