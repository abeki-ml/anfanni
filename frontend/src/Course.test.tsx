// Phase 15, Parts 1 and 2: the course video with chapters, progress, and the certificate pages.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { loggedInAs, learner, renderApp } from './test-utils'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

type Chapter = { id: string; position: number; title: string; start_seconds: number; summary: string | null; done: boolean }
const chapters = (): Chapter[] => [
  { id: 'c1', position: 1, title: 'Introduction', start_seconds: 0, summary: 'What the course covers.', done: false },
  { id: 'c2', position: 2, title: 'Excel basics', start_seconds: 330, summary: 'Cells, formulas and tables.', done: false },
  { id: 'c3', position: 3, title: 'SQL', start_seconds: 3735, summary: null, done: false },
]
const video = (overrides = {}) => ({
  id: 'v1', kind: 'main', youtube_id: 'PSNXoAs2FtQ', title: 'Data Analyst Bootcamp for Beginners', creator: 'freeCodeCamp.org (Alex Freberg)', embeddable: true,
  watch_url: 'https://www.youtube.com/watch?v=PSNXoAs2FtQ', chapters: chapters(), ...overrides,
})
const progress = (done: number, next?: Chapter) => ({
  done, total: 3, percent: Math.round((100 * done) / 3), complete: done === 3, needed_for_certificate: 3, enough_for_certificate: done >= 3,
  continue_from: next && done ? { id: next.id, position: next.position, title: next.title, start_seconds: next.start_seconds } : null,
})

let course: Record<string, unknown>
let certificate: Record<string, unknown>
let ticks: { id: string; done: boolean }[]
let issued: { full_name: string; confirm: boolean }[]
const certData = { code: 'ANF-7K3Q-9XPD', full_name: 'Aisha Folake Bello', track: 'Data Analysis', track_slug: 'data-analysis', issued_at: '2026-12-18', status: 'issued', valid: true, issued_by: 'Àǹfààní', signed_by: 'Faridat Akindele', signed_title: 'Founder' }

beforeEach(() => {
  window.scrollTo = vi.fn()
  ticks = []
  issued = []
  course = { track: { slug: 'data-analysis', title: 'Data Analysis' }, videos: [video(), video({ id: 'v2', kind: 'starter', youtube_id: 'cWGQncQxaHI', title: 'Learn Google Sheets', creator: 'freeCodeCamp.org (Eamonn Cottrell)', chapters: [] })], progress: progress(0), go_deeper: [{ label: 'HubSpot Academy', url: 'https://academy.hubspot.com/', note: 'Free courses.' }] }
  certificate = { items: [{ key: 'chapters', label: 'Watch the course and tick at least 80% of its chapters', met: false, detail: '0 of 3 chapters ticked; you need 3 (80%)' }, { key: 'quiz', label: 'Pass the track quizzes (60% or more)', met: false, detail: '0 of 3 quizzes passed' }, { key: 'capstone', label: 'Finish the capstone project in Build Portfolio and have it approved', met: false, detail: 'Waiting for approval.' }], eligible: false, certificate: null, profile_name: 'Aisha Bello' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (path === '/api/tracks/data-analysis') {
        return new Response(JSON.stringify({ slug: 'data-analysis', title: 'Data Analysis', level: 'Beginner', summary: 'Learn data.', who_its_for: 'Beginners', device_needed: 'Phone', skills_taught: [], tools: [], modules: [], lesson_count: 0, completed_count: 0, projects: [], next_lesson_id: null }), { status: 200 })
      }
      if (path === '/api/tracks/data-analysis/course') return new Response(JSON.stringify(course), { status: 200 })
      if (path === '/api/tracks/data-analysis/certificate' && method === 'GET') return new Response(JSON.stringify(certificate), { status: 200 })
      if (path === '/api/tracks/data-analysis/certificate' && method === 'POST') {
        issued.push(body)
        certificate = { ...certificate, certificate: { ...certData, full_name: body.full_name } }
        return new Response(JSON.stringify(certData), { status: 200 })
      }
      if (path.startsWith('/api/chapters/') && method === 'PUT') {
        const id = path.split('/')[3]
        ticks.push({ id, done: body.done })
        const list = chapters().map((c) => ({ ...c, done: c.id === id ? body.done : false }))
        return new Response(JSON.stringify(progress(body.done ? 1 : 0, list.find((c) => !c.done))), { status: 200 })
      }
      if (path.startsWith('/api/verify/ANF-REVOKED')) return new Response(JSON.stringify({ ...certData, code: 'ANF-REVOKED', status: 'revoked', valid: false }), { status: 200 })
      if (path.startsWith('/api/verify/ANF-7K3Q-9XPD')) return new Response(JSON.stringify(certData), { status: 200 })
      if (path.startsWith('/api/verify/')) return new Response(JSON.stringify({ detail: 'No certificate with this ID was found.' }), { status: 404 })
      return new Response('{}', { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = () => renderApp('/tracks/data-analysis', loggedInAs(learner))

describe('the course video', () => {
  it('shows a picture, not the player, until it is pressed, and credits the creator', async () => {
    open()
    expect(await screen.findByText(/Data Analyst Bootcamp for Beginners, by freeCodeCamp.org \(Alex Freberg\)/)).toBeTruthy()
    expect(document.querySelector('iframe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /play data analyst bootcamp/i }))
    const frame = document.querySelector('iframe')!
    expect(frame.getAttribute('src')).toContain('https://www.youtube-nocookie.com/embed/PSNXoAs2FtQ')
    expect(frame.getAttribute('src')).not.toContain('start=')
  })

  it('lists the chapters with their times and summaries, and a timestamp jumps the player there', async () => {
    open()
    expect(await screen.findByText('2. Excel basics')).toBeTruthy()
    expect(screen.getByText('Cells, formulas and tables.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /play from 5:30: excel basics/i }))
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=330')
    fireEvent.click(screen.getByRole('button', { name: /play from 1:02:15: sql/i }))
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=3735')
  })

  it('ticks a chapter, shows the progress and offers to continue from the next one', async () => {
    open()
    fireEvent.click(await screen.findByRole('checkbox', { name: /done: introduction/i }))
    await waitFor(() => expect(screen.getByText(/1 of 3 chapters done/)).toBeTruthy())
    expect(ticks).toEqual([{ id: 'c1', done: true }])
    const cont = screen.getByRole('button', { name: /continue from chapter 2: excel basics/i })
    fireEvent.click(cont)
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=330')
    expect(screen.getByRole('progressbar', { name: /chapters done/i }).getAttribute('aria-valuenow')).toBe('33')
  })

  it('says how many chapters the certificate needs (80%)', async () => {
    course = { ...course, progress: { ...progress(1, chapters()[1]), total: 70, percent: 1, needed_for_certificate: 56 } }
    open()
    expect(await screen.findByText(/56 \(80%\) are needed for the certificate/)).toBeTruthy()
  })

  it('shows "Watch on YouTube" when the video cannot be embedded', async () => {
    course = { ...course, videos: [video({ embeddable: false })] }
    open()
    const link = await screen.findByRole('link', { name: /watch on youtube/i })
    expect(link.getAttribute('href')).toBe('https://www.youtube.com/watch?v=PSNXoAs2FtQ')
    expect(document.querySelector('iframe')).toBeNull()
  })

  it('shows starter videos, the go-deeper link and the next step button', async () => {
    open()
    expect(await screen.findByText('Start here')).toBeTruthy()
    expect(screen.getByText(/Learn Google Sheets, by freeCodeCamp.org \(Eamonn Cottrell\)/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /hubspot academy/i }).getAttribute('href')).toBe('https://academy.hubspot.com/')
    expect(screen.getByRole('link', { name: 'Next step: Build your portfolio' }).getAttribute('href')).toBe('/build')
  })

  it('lists the chapters of a starter video so you can jump to a part, without ticks', async () => {
    const starter = (course.videos as { kind: string; chapters: unknown[] }[])[1]
    starter.chapters = [
      { id: 's1', position: 1, title: 'Course Overview', start_seconds: 0, summary: 'x', done: false },
      { id: 's2', position: 2, title: 'Pie Chart', start_seconds: 4_000, summary: 'y', done: false },
    ]
    open()
    fireEvent.click(await screen.findByText(/jump to a part \(2 chapters\)/i))
    fireEvent.click(screen.getByRole('button', { name: /play learn google sheets from 1:06:40: pie chart/i }))
    expect(document.querySelector('iframe')!.getAttribute('src')).toContain('start=4000')
    expect(screen.queryByRole('checkbox', { name: /done: pie chart/i })).toBeNull()
  })

  it('scrolls a long chapter list instead of making the page endless', async () => {
    const main = (course.videos as { chapters: unknown[] }[])[0]
    main.chapters = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, position: i + 1, title: `Part ${i + 1}`, start_seconds: i * 60, summary: null, done: false }))
    open()
    const list = await screen.findByRole('list', { name: 'Chapters' })
    expect(list.className).toContain('overflow-y-auto')
    expect(screen.getByText(/long course with 30 chapters/i)).toBeTruthy()
  })

  it('does not offer ticks to a visitor, and invites them to sign up', async () => {
    renderApp('/tracks/data-analysis')
    expect(await screen.findByText('1. Introduction')).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /done:/i })).toBeNull()
    expect(screen.getByRole('link', { name: /sign up free/i })).toBeTruthy()
  })
})

describe('the certificate on the track page', () => {
  it('lists the three requirements and does not ask for a name until they are met', async () => {
    open()
    expect(await screen.findByText(/0 of 3 chapters ticked; you need 3 \(80%\)/)).toBeTruthy()
    expect(screen.getByText(/at least 80% of its chapters/i)).toBeTruthy()
    expect(screen.getByText(/waiting for approval/i)).toBeTruthy()
    expect(screen.queryByLabelText(/full name, exactly as it should appear/i)).toBeNull()
  })

  it('asks the learner to confirm the name, and issuing needs the confirmation ticked', async () => {
    certificate = { ...certificate, eligible: true, items: (certificate.items as { met: boolean }[]).map((i) => ({ ...i, met: true })) }
    open()
    const name = await screen.findByLabelText(/full name, exactly as it should appear/i)
    const button = screen.getByRole('button', { name: /issue my certificate/i })
    fireEvent.change(name, { target: { value: 'Aisha Folake Bello' } })
    expect(button.hasAttribute('disabled')).toBe(true) // nothing is issued until the learner confirms
    fireEvent.click(screen.getByLabelText(/i cannot change it after the certificate is issued/i))
    fireEvent.click(button)
    await waitFor(() => expect(issued).toEqual([{ full_name: 'Aisha Folake Bello', confirm: true }]))
    expect(await screen.findByText(/Certificate ANF-7K3Q-9XPD/)).toBeTruthy()
    expect(screen.getByText(/the name is locked/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: /view, download or print/i }).getAttribute('href')).toBe('/certificates/ANF-7K3Q-9XPD')
  })
})

describe('the certificate page and the public verify page', () => {
  it('shows everything the certificate must show, and prints', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    renderApp('/certificates/ANF-7K3Q-9XPD')
    const sheet = await screen.findByRole('article', { name: /certificate for aisha folake bello/i })
    const text = sheet.textContent ?? ''
    for (const part of ['Aisha Folake Bello', 'Data Analysis', 'has successfully completed', '2026-12-18', 'ANF-7K3Q-9XPD', 'Issued by Àǹfààní', 'Faridat Akindele', 'Founder', '/verify/ANF-7K3Q-9XPD']) {
      expect(text).toContain(part)
    }
    expect(text).toContain('Course videos by their credited creators. This certificate is issued by Àǹfààní and is not endorsed by them.')
    expect(within(sheet).getByRole('img', { name: /qr code to verify certificate anf-7k3q-9xpd/i }).getAttribute('src')).toContain('/api/verify/ANF-7K3Q-9XPD/qr.svg')
    fireEvent.click(screen.getByRole('button', { name: /download \/ print/i }))
    expect(print).toHaveBeenCalledTimes(1)
    expect(document.head.querySelector('style[data-print-page]')?.textContent).toContain('A4 landscape')
  })

  it('marks a revoked certificate clearly', async () => {
    renderApp('/certificates/ANF-REVOKED')
    expect(await screen.findByText(/has been revoked and is no longer valid/i)).toBeTruthy()
    expect(screen.getAllByText(/revoked/i).length).toBeGreaterThan(1)
  })

  it('verify page: valid shows only name, course, date and ID', async () => {
    renderApp('/verify/ANF-7K3Q-9XPD')
    expect(await screen.findByText('Valid certificate')).toBeTruthy()
    const page = document.body.textContent ?? ''
    for (const part of ['Aisha Folake Bello', 'Data Analysis', '2026-12-18', 'ANF-7K3Q-9XPD']) expect(page).toContain(part)
    for (const hidden of ['@', 'whatsapp', 'phone']) expect(page.toLowerCase()).not.toContain(hidden)
  })

  it('verify page: revoked and not-found say so', async () => {
    renderApp('/verify/ANF-REVOKED')
    expect(await screen.findByText('Revoked certificate')).toBeTruthy()
    cleanup()
    renderApp('/verify/ANF-NOPE-NOPE')
    expect(await screen.findByText('No certificate with this ID')).toBeTruthy()
  })
})
