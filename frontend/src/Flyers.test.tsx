// Phase 17: flyers and the "not manually verified" wording: placeholders, lazy fixed-shape pictures, enlarge, credit, low-data mode,
// the official link and source on every item, and the admin's upload rules.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { admin, loggedInAs, renderApp } from './test-utils'
import { FLYER_TYPES, MAX_FLYER_BYTES, flyerProblem } from './lib/flyers'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const base = {
  organisation: 'Kwara AI', event_type: null, location_scope: 'kwara', deadline: null, deadline_note: null, closing_soon: false, event_start: null, event_end: null,
  time_known: false, venue: null, city: null, mode: null, cost: null, price_note: null, recurrence_note: null, topics: [], source_url: 'https://summit.example.org/2027',
  source_type: 'official', last_checked_at: null, verified: false, description: 'A description.', source_name: 'Kwara AI', official_url: 'https://summit.example.org/register',
  official_label: 'Apply on official site', image_thumb_url: null, image_url: null, image_credit: null,
}
const withFlyer = { ...base, id: 'a1', title: 'AI Summit', type: 'event', status: 'upcoming', event_start: '2027-02-01T09:00:00+00:00', official_label: 'Register', image_thumb_url: 'https://img.example/thumb.webp', image_url: 'https://img.example/detail.webp', image_credit: 'Kwara AI' }
const noFlyer = { ...base, id: 'b1', title: 'Data Internship', type: 'internship', status: 'open', closing_soon: true, deadline: '2027-01-05' }
const grant = { ...base, id: 'c1', title: 'Girls in Tech Scholarship', type: 'grant', status: 'open' }
const verified = { ...base, id: 'd1', title: 'Checked Fellowship', type: 'fellowship', status: 'open', verified: true, last_checked_at: '2026-12-10T10:00:00Z' }

let answers: Record<string, unknown>
let calls: { path: string; method: string; body: unknown; type: string | null }[]

beforeEach(() => {
  window.scrollTo = vi.fn()
  window.localStorage.clear()
  calls = []
  answers = {
    '/api/config': { require_verification: false, demo_enabled: true },
    '/api/opportunities': [noFlyer, grant, verified],
    '/api/events': { dated: [withFlyer], watch: [] },
    '/api/communities': [{ name: 'GDG Ilorin', focus: 'DevFest', url: 'https://gdg.community.dev/gdg-ilorin' }],
    '/api/opportunities/a1': { ...withFlyer, eligibility_text: null, benefits: null, application_url: null, registration_url: 'https://summit.example.org/register', organiser_community: 'Kwara AI' },
    '/api/opportunities/b1': { ...noFlyer, official_url: 'https://apply.example.org', eligibility_text: null, benefits: null, application_url: 'https://apply.example.org', registration_url: null, organiser_community: null },
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ path, method: init?.method ?? 'GET', body: init?.body ?? null, type: headers['Content-Type'] ?? null })
      if (path === '/api/admin/check') return new Response('{"ok":true}', { status: 200 })
      if (path in answers) return new Response(JSON.stringify(answers[path]), { status: 200 })
      return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

const card = (title: RegExp) => screen.getByRole('link', { name: title }).closest('li') as HTMLElement

describe('cards', () => {
  it('show a placeholder with an icon when there is no picture, and never a broken image', async () => {
    renderApp('/opportunities')
    await screen.findByRole('link', { name: /data internship/i })
    expect(within(card(/data internship/i)).getByTestId('flyer-placeholder').textContent).toContain('Internship')
    expect(within(card(/girls in tech/i)).getByTestId('flyer-placeholder').textContent).toContain('Scholarship or grant')
    expect(document.querySelector('img[alt$="flyer"]')).toBeNull()
  })

  it('show the small picture, lazy loaded, with alt text "<title> flyer", inside a fixed-shape box', async () => {
    renderApp('/opportunities?tab=events')
    const image = await screen.findByAltText('AI Summit flyer')
    expect(image.getAttribute('src')).toBe('https://img.example/thumb.webp')
    expect(image.getAttribute('loading')).toBe('lazy')
    expect(image.parentElement?.className).toContain('aspect-[16/9]') // the box has its shape before the picture arrives
  })

  it('fall back to the placeholder when a picture fails to load', async () => {
    renderApp('/opportunities?tab=events')
    fireEvent.error(await screen.findByAltText('AI Summit flyer'))
    await waitFor(() => expect(screen.queryByAltText('AI Summit flyer')).toBeNull())
    expect(screen.getAllByTestId('flyer-placeholder').length).toBeGreaterThan(0)
  })

  it('hide pictures in low-data mode and show the placeholder instead', async () => {
    renderApp('/opportunities?tab=events')
    await screen.findByAltText('AI Summit flyer')
    fireEvent.click(screen.getByLabelText(/low-data mode/i))
    await waitFor(() => expect(screen.queryByAltText('AI Summit flyer')).toBeNull())
    expect(screen.getAllByTestId('flyer-placeholder').length).toBeGreaterThan(0)
    expect(window.localStorage.getItem('anfanni-text-only')).toBe('1')
  })

  it('remember low-data mode', async () => {
    window.localStorage.setItem('anfanni-text-only', '1')
    renderApp('/opportunities?tab=events')
    await screen.findByText('AI Summit')
    expect(screen.queryByAltText('AI Summit flyer')).toBeNull()
  })

  it('show the source name and the official link on every item, and Register for events', async () => {
    renderApp('/opportunities')
    await screen.findByRole('link', { name: /data internship/i })
    const internship = within(card(/data internship/i))
    expect(internship.getByText('Source: Kwara AI')).toBeTruthy()
    expect(internship.getByRole('link', { name: /apply on official site/i }).getAttribute('href')).toBe('https://summit.example.org/register')
    cleanup()
    renderApp('/opportunities?tab=events')
    expect(within(await screen.findByRole('link', { name: 'AI Summit' }).then((l) => l.closest('li') as HTMLElement)).getByRole('link', { name: /^register/i })).toBeTruthy()
  })

  it('show "Closing soon" only on items that have it, and keep items with no deadline', async () => {
    renderApp('/opportunities')
    await screen.findByRole('link', { name: /data internship/i })
    expect(within(card(/data internship/i)).getByText('Closing soon')).toBeTruthy()
    expect(within(card(/girls in tech/i)).queryByText('Closing soon')).toBeNull()
    expect(screen.getAllByText('No deadline announced.').length).toBeGreaterThan(0)
  })
})

describe('honest wording', () => {
  it('says the listings are not manually verified, and shows "Verified" only on an item a person really checked', async () => {
    renderApp('/opportunities')
    expect(await screen.findByText(/not manually verified/i)).toBeTruthy()
    expect(screen.getAllByText('Verified')).toHaveLength(1)
    expect(within(card(/checked fellowship/i)).getByText('Verified')).toBeTruthy()
    expect(within(card(/checked fellowship/i)).getByText(/checked against the source on 10 dec 2026/i)).toBeTruthy()
    expect(within(card(/girls in tech/i)).queryByText(/checked against/i)).toBeNull()
  })

  it('keeps the strict wording when verification is switched on', async () => {
    answers['/api/config'] = { require_verification: true, demo_enabled: true }
    renderApp('/opportunities')
    await screen.findByRole('link', { name: /data internship/i })
    await waitFor(() => expect(screen.getByText(/checked against its official source by a person/i)).toBeTruthy())
    expect(screen.queryByText(/not manually verified/i)).toBeNull()
  })

  it('the landing page does not claim that a person checked everything when verification is off', async () => {
    renderApp('/')
    expect(await screen.findByText('Real sources, clear links')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Verified means a person checked it')
  })
})

describe('the detail page', () => {
  it('shows the large flyer, the credit, the link to the official page and enlarges on click', async () => {
    renderApp('/opportunities/a1')
    const image = await screen.findByAltText('AI Summit flyer')
    expect(image.getAttribute('src')).toBe('https://img.example/detail.webp')
    expect(screen.getByText(/^Image: Kwara AI/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Official page' }).getAttribute('href')).toBe('https://summit.example.org/2027')
    expect(screen.getByRole('link', { name: /^register/i }).getAttribute('href')).toBe('https://summit.example.org/register')
    fireEvent.click(screen.getByRole('button', { name: /enlarge the flyer/i }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByAltText('AI Summit flyer')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('says plainly when the picture is only the organiser\'s brand image from their homepage', async () => {
    answers['/api/opportunities/a1'] = { ...(answers['/api/opportunities/a1'] as object), image_via: 'organiser homepage: brand image', image_page_url: 'https://kwara-ai.example.org/' }
    renderApp('/opportunities/a1')
    await screen.findByAltText('AI Summit flyer')
    expect(screen.getByText(/Image: Kwara AI \(the organiser's brand image from their homepage\)/)).toBeTruthy()
    expect(screen.getByRole('link', { name: "Organiser's homepage" }).getAttribute('href')).toBe('https://kwara-ai.example.org/')
  })

  it('links the picture to the page it was taken from, for example an event listing', async () => {
    answers['/api/opportunities/a1'] = { ...(answers['/api/opportunities/a1'] as object), image_via: 'event listing (lu.ma): og:image', image_page_url: 'https://lu.ma/kwara-ai' }
    renderApp('/opportunities/a1')
    expect((await screen.findByRole('link', { name: 'Official page' })).getAttribute('href')).toBe('https://lu.ma/kwara-ai')
  })

  it('shows a placeholder and no credit when there is no flyer', async () => {
    renderApp('/opportunities/b1')
    await screen.findByRole('heading', { level: 1, name: 'Data Internship' })
    expect(screen.getByTestId('flyer-placeholder')).toBeTruthy()
    expect(screen.queryByText(/^Image:/)).toBeNull()
    expect(screen.getByText('Not manually verified')).toBeTruthy()
    expect(screen.getByRole('link', { name: /apply on official site/i }).getAttribute('href')).toBe('https://apply.example.org')
  })
})

describe('admin flyer controls', () => {
  const item = { ...noFlyer, published: true, require_verification: false, is_verified: false, verified_by: null, eligibility_rules: null, needs_recheck: false, eligibility_text: null, benefits: null, application_url: null, registration_url: null, organiser_community: null }

  async function openEditor() {
    answers['/api/admin/opportunities'] = [item]
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: /opportunities and events/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    return screen.findByRole('heading', { name: 'Flyer' })
  }

  it('says that verification is off and that every open item is public', async () => {
    answers['/api/admin/opportunities'] = [item]
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: /opportunities and events/i }))
    expect(await screen.findByText(/verification is switched off/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /mark as verified/i })).toBeTruthy()
    expect(screen.getByText('Public')).toBeTruthy()
  })

  it('uploads a jpg, png or webp as the raw body, with its own type', async () => {
    await openEditor()
    answers['/api/admin/opportunities/b1/image'] = { ...item, image_thumb_url: 'https://img.example/new-thumb.webp', image_url: 'https://img.example/new.webp', image_credit: 'Kwara AI' }
    const file = new File([new Uint8Array(1000)], 'my flyer (final)<script>.png', { type: 'image/png' })
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } })
    expect(await screen.findByText('Flyer saved.')).toBeTruthy()
    const sent = calls.find((c) => c.path === '/api/admin/opportunities/b1/image' && c.method === 'POST')!
    expect(sent.type).toBe('image/png')
    expect(sent.body).toBe(file) // the picture itself: the file name is never sent
    expect((await screen.findByAltText('Data Internship flyer')).getAttribute('src')).toBe('https://img.example/new-thumb.webp')
  })

  it.each([
    ['a pdf', new File(['x'], 'a.pdf', { type: 'application/pdf' }), /jpg, png or webp/i],
    ['an svg', new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }), /jpg, png or webp/i],
    ['a gif', new File(['x'], 'a.gif', { type: 'image/gif' }), /jpg, png or webp/i],
    ['an empty file', new File([], 'a.png', { type: 'image/png' }), /empty/i],
  ])('refuses %s without sending anything', async (_name, file, message) => {
    await openEditor()
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } })
    expect((await screen.findByRole('alert')).textContent).toMatch(message)
    expect(calls.some((c) => c.path.endsWith('/image'))).toBe(false)
  })

  it('refuses a file over 5 MB without sending it', async () => {
    await openEditor()
    const big = new File(['x'], 'big.png', { type: 'image/png' })
    Object.defineProperty(big, 'size', { value: MAX_FLYER_BYTES + 1 })
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [big] } })
    expect((await screen.findByRole('alert')).textContent).toMatch(/bigger than 5 MB/i)
    expect(calls.some((c) => c.path.endsWith('/image'))).toBe(false)
  })

  it('removes a flyer and fetches one from the official page', async () => {
    answers['/api/admin/opportunities'] = [{ ...item, image_thumb_url: 'https://img.example/t.webp', image_url: 'https://img.example/d.webp', image_credit: 'Kwara AI' }]
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: /opportunities and events/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    answers['/api/admin/opportunities/b1/image'] = { ...item }
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('Flyer removed.')).toBeTruthy()
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/api/admin/opportunities/b1/image')).toBe(true)
    answers['/api/admin/opportunities/b1/image/fetch'] = { ...item, image_thumb_url: 'https://img.example/f.webp', image_url: 'https://img.example/f2.webp', image_credit: 'Kwara AI' }
    fireEvent.click(screen.getByRole('button', { name: /fetch from the official page/i }))
    expect(await screen.findByText(/fetched from the official page/i)).toBeTruthy()
  })

  it('has the same rules as the server', () => {
    expect(FLYER_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp'])
    expect(flyerProblem({ type: 'image/webp', size: MAX_FLYER_BYTES })).toBeNull()
    expect(flyerProblem({ type: 'image/png', size: MAX_FLYER_BYTES + 1 })).toMatch(/5 MB/)
  })
})
