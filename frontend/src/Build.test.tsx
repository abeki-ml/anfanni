// Phase 15, Part 3: Build Portfolio (role, checklist, project page, review, case study, CV, public portfolio) and the new admin tabs.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { admin, learner, loggedInAs, renderApp } from './test-utils'
import { MAX_SCREENSHOT_BYTES, screenshotProblem } from './lib/screenshots'

vi.mock('./lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }) } },
  SUPABASE_NOT_SET_UP: 'Login is not set up yet.',
}))

const brief = (level: string, title: string) => ({
  id: `b-${level}`, role: 'data-analyst', level, level_label: level[0].toUpperCase() + level.slice(1), title, client: 'A store in Ilorin (practice scenario, not a real company)', est_hours: 8,
  skills: ['Charts'], tools: ['Google Sheets'], problem: 'The owner cannot see which products sell.', why_it_matters: 'Decisions need evidence.',
  resources: [{ label: 'Kaggle Datasets', url: 'https://www.kaggle.com/datasets', note: 'Public data.' }], deliverables: ['A dashboard'], acceptance: ['Charts have titles'],
  practice_note: 'This is a practice scenario. The client is not a real company.',
})
const hub = (ready = 0, withRole = true) => ({
  roles: [
    { slug: 'data-analyst', title: 'Data Analyst', track_slug: 'data-analysis', employers_look_for: ['You turn tables into answers.'] },
    { slug: 'ai-engineer', title: 'AI Engineer', track_slug: 'ai-engineering', employers_look_for: ['You build with language models.'] },
  ],
  target_role: withRole ? 'data-analyst' : null, needs_track: !withRole, active_track: withRole ? { slug: 'data-analysis', title: 'Data Analysis' } : null,
  role: withRole ? {
    slug: 'data-analyst', title: 'Data Analyst', track_slug: 'data-analysis', employers_look_for: ['You turn tables into answers.'], ready, total: 3,
    items: [
      { level: 'beginner', level_label: 'Beginner', brief: brief('beginner', 'Retail sales dashboard'), project: ready ? { id: 'p1', status: 'ready', milestones_done: 7 } : null, counts: ready > 0 },
      { level: 'intermediate', level_label: 'Intermediate', brief: brief('intermediate', 'SQL customer analysis'), project: null, counts: false },
      { level: 'capstone', level_label: 'Capstone', brief: null, project: null, counts: false },
    ],
  } : null,
  milestones: [], setup_guide_md: '', guides: { github_profile: '## A clean GitHub profile\n- Pin your best projects.', linkedin: '## LinkedIn headline', interview: '## PRTR shape' },
  profile: { headline: '', github_url: '', linkedin_url: '', skills: [], show_contact: false, bio: '', portfolio_public: false, username: 'aisha-bello-3fa9' }, certificates: [],
})
const milestoneList = (done: string[]) => ['requirements', 'data', 'build', 'test', 'document', 'deploy', 'present'].map((key, i) => ({ key, title: ['Requirements', 'Data and setup', 'Build', 'Test', 'Document', 'Deploy / share', 'Present'][i], done: done.includes(key) }))
const project = (overrides = {}) => ({
  id: 'p1', brief: brief('beginner', 'Retail sales dashboard'), status: 'in_progress', milestones: milestoneList([]), milestones_done: 0, repo_url: null, live_url: null, description: null,
  screenshot_url: null, screenshot_path: null, review: null, admin_note: null, counts_for_portfolio: false, case_study: null, case_study_draft: null, case_study_approved: false,
  setup_guide_md: '## Set up like a professional', coach_history: [], ...overrides,
})
const review = { criteria: [{ criterion: 'Charts have titles', met: true, note: 'Shown.' }], met: 1, of: 1, strengths: ['Clear README'], fixes: ['Label the axes'], summary: 'A solid dashboard.', ready: true, needed: 1, note: 'The AI read your write-up and links. It cannot open your code or live site.' }

type Call = { method: string; path: string; body: Record<string, unknown> | null }
let calls: Call[]
let answers: Record<string, unknown>
let onSubmit: () => Response

beforeEach(() => {
  window.scrollTo = vi.fn()
  calls = []
  answers = { '/api/build': hub(0, false), '/api/build/projects/p1': project() }
  onSubmit = () => new Response(JSON.stringify(project({ status: 'ready', review, repo_url: 'https://github.com/aisha/x', description: 'x'.repeat(60) })), { status: 200 })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '')
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
      if (path.startsWith('/api/chat')) return new Response('[]', { status: 200 })
      if (method !== 'GET') calls.push({ method, path, body })
      if (path.endsWith('/submit')) return onSubmit()
      if (path === '/api/build/target-role') { answers['/api/build'] = hub(0, true); return new Response(JSON.stringify({ target_role: body?.role }), { status: 200 }) }
      if (path.includes('/milestones/')) return new Response(JSON.stringify({ milestones: milestoneList([path.split('/').pop()!]), milestones_done: 1 }), { status: 200 })
      if (path.endsWith('/case-study/draft')) return new Response(JSON.stringify({ draft: { problem: 'P', tools: 'T', what_i_did: 'W', result: '(Add this yourself.)' } }), { status: 200 })
      if (path.endsWith('/case-study')) return new Response(JSON.stringify({ case_study: body, case_study_approved: body?.approved }), { status: 200 })
      if (path === '/api/build/portfolio') return new Response(JSON.stringify({ saved: true, portfolio_public: body?.portfolio_public, username: 'aisha' }), { status: 200 })
      if (path.startsWith('/api/build/briefs/') && path.endsWith('/start')) return new Response(JSON.stringify(project({ id: 'p9' })), { status: 200 })
      if (path.split('?')[0] in answers) return new Response(JSON.stringify(answers[path.split('?')[0]]), { status: 200 })
      return new Response('{}', { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (path = '/build') => renderApp(path, loggedInAs(learner))

describe('Build Portfolio: role and checklist', () => {
  it('asks the learner to choose a track first when none is active (the role follows the track)', async () => {
    open()
    expect(await screen.findByText(/choose your track first/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Go to Learn' }).getAttribute('href')).toBe('/tracks')
    expect(screen.queryByRole('radio')).toBeNull() // no hand-picked role any more
    expect(screen.queryByTestId('portfolio-ready')).toBeNull()
  })

  it('shows the role of the active track and exactly three projects with "Portfolio ready: 0 of 3"', async () => {
    answers['/api/build'] = hub(0, true)
    open()
    expect(await screen.findByText(/what employers look for in a data analyst/i)).toBeTruthy()
    expect(screen.getByText(/your role follows your track, data analysis/i)).toBeTruthy()
    expect(screen.getByTestId('portfolio-ready').textContent).toBe('Portfolio ready: 0 of 3')
    expect(screen.getByText('Retail sales dashboard')).toBeTruthy()
    expect(screen.getAllByText(/practice scenario, not a real company/i).length).toBeGreaterThan(0)
    expect(screen.getByText(/this brief is being checked by the team/i)).toBeTruthy() // the capstone brief is not published yet
  })

  it('shows the progress and marks the capstone as needing approval', async () => {
    answers['/api/build'] = hub(1, true)
    open()
    expect((await screen.findByTestId('portfolio-ready')).textContent).toBe('Portfolio ready: 1 of 3')
    expect(screen.getByText(/counts for your portfolio/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /continue this project/i })).toBeTruthy()
  })

  it('lists the six steps in order', async () => {
    answers['/api/build'] = hub(0, true)
    open()
    const headings = (await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent)
    expect(headings.filter((h) => /^\d\./.test(h ?? ''))).toEqual(['1. Target role', '2. Portfolio checklist', '3. Build each project', '4. Present it', '5. Public portfolio page', '6. Your CV'])
  })

  it('saves the public portfolio details and says it is private until switched on', async () => {
    answers['/api/build'] = hub(0, true)
    open()
    fireEvent.change(await screen.findByLabelText('Headline'), { target: { value: 'Aspiring data analyst' } })
    fireEvent.change(screen.getByLabelText(/skills \(separate/i), { target: { value: 'Excel, SQL' } })
    fireEvent.click(screen.getByLabelText(/show my portfolio publicly/i))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/build/portfolio')).toBe(true))
    expect(calls.find((c) => c.path === '/api/build/portfolio')?.body).toMatchObject({ headline: 'Aspiring data analyst', skills: ['Excel', 'SQL'], portfolio_public: true, show_contact: false })
    expect(screen.getByText(/private until you switch it on/i)).toBeTruthy()
  })
})

describe('a project page', () => {
  it('shows the brief, a practice note, the setup guide, milestones and the Project Coach', async () => {
    open('/build/projects/p1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Retail sales dashboard' })).toBeTruthy()
    expect(screen.getByText(/this is a practice scenario/i)).toBeTruthy()
    expect(screen.getByText('The owner cannot see which products sell.')).toBeTruthy()
    expect(screen.getByRole('link', { name: /kaggle datasets/i }).getAttribute('href')).toBe('https://www.kaggle.com/datasets')
    expect(screen.getByText(/setup guide: github, folders, readme/i)).toBeTruthy()
    expect(screen.getByRole('heading', { name: /your project coach/i })).toBeTruthy()
    expect(screen.getByLabelText(/your message to the project coach/i)).toBeTruthy()
    expect(screen.getAllByRole('checkbox', { name: /requirements|data and setup|build|test|document|deploy|present/i }).length).toBe(7)
  })

  it('ticks a milestone', async () => {
    open('/build/projects/p1')
    fireEvent.click(await screen.findByRole('checkbox', { name: /requirements: not done/i }))
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /requirements: done/i })).toBeTruthy())
    expect(screen.getByText(/milestones: 1 of 7 done/i)).toBeTruthy()
    expect(calls[0]).toMatchObject({ method: 'PUT', path: '/api/build/projects/p1/milestones/requirements', body: { done: true } })
  })

  it('submits for review and shows strengths, fixes and the honest note', async () => {
    open('/build/projects/p1')
    fireEvent.change(await screen.findByLabelText(/github repository link/i), { target: { value: 'https://github.com/aisha/x' } })
    fireEvent.change(screen.getByLabelText(/what did you build/i), { target: { value: 'I built a sales dashboard with four charts. '.repeat(2) } })
    fireEvent.click(screen.getByRole('button', { name: /submit for review/i }))
    expect(await screen.findByText('AI review')).toBeTruthy()
    expect(screen.getByText('Clear README')).toBeTruthy()
    expect(screen.getByText('Label the axes')).toBeTruthy()
    expect(screen.getByText(/cannot open your code or live site/i)).toBeTruthy()
    expect(calls.find((c) => c.path.endsWith('/submit'))?.body).toMatchObject({ repo_url: 'https://github.com/aisha/x', live_url: null, screenshot_path: null })
  })

  it('shows the AI-busy message in a friendly way and keeps what the learner typed', async () => {
    onSubmit = () => new Response(JSON.stringify({ detail: 'The AI is busy, please try again in a moment.' }), { status: 503 })
    open('/build/projects/p1')
    fireEvent.change(await screen.findByLabelText(/github repository link/i), { target: { value: 'https://github.com/aisha/x' } })
    fireEvent.change(screen.getByLabelText(/what did you build/i), { target: { value: 'I built a sales dashboard with four charts. '.repeat(2) } })
    fireEvent.click(screen.getByRole('button', { name: /submit for review/i }))
    expect(await screen.findByText('The AI is busy, please try again in a moment.')).toBeTruthy()
    expect((screen.getByLabelText(/github repository link/i) as HTMLInputElement).value).toBe('https://github.com/aisha/x')
  })

  it('a capstone says it needs the team approval, and an approved project says so', async () => {
    answers['/api/build/projects/p1'] = project({ status: 'approved', review, admin_note: 'Great work', brief: { ...brief('capstone', 'Food price trends'), level: 'capstone' } })
    open('/build/projects/p1')
    expect(await screen.findByText(/this project is approved and counts/i)).toBeTruthy()
    expect(screen.getByText(/note from the team/i).parentElement?.textContent).toContain('Great work')
    expect(screen.queryByRole('button', { name: /submit/i })).toBeNull()
  })

  it('a finished project can draft a case study, and nothing is public until the learner approves it', async () => {
    answers['/api/build/projects/p1'] = project({ status: 'ready', review })
    open('/build/projects/p1')
    fireEvent.click(await screen.findByRole('button', { name: /draft my case study/i }))
    await waitFor(() => expect((screen.getByLabelText(/^result$/i) as HTMLTextAreaElement).value).toBe('(Add this yourself.)'))
    const approve = screen.getByLabelText(/i have read this, it is true/i) as HTMLInputElement
    expect(approve.checked).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /save case study/i }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/case-study') && c.method === 'PUT')).toBe(true))
    expect(calls.find((c) => c.path.endsWith('/case-study') && c.method === 'PUT')?.body).toMatchObject({ approved: false })
    expect(await screen.findByText(/not on your public page until you approve it/i)).toBeTruthy()
  })

  it('does not offer a case study for unfinished work', async () => {
    open('/build/projects/p1')
    await screen.findByRole('heading', { level: 1, name: 'Retail sales dashboard' })
    expect(screen.queryByRole('button', { name: /draft my case study/i })).toBeNull()
  })
})

describe('screenshots', () => {
  it('accepts images up to 2 MB and refuses everything else', () => {
    expect(screenshotProblem({ type: 'image/png', size: 1000 })).toBeNull()
    expect(screenshotProblem({ type: 'image/jpeg', size: MAX_SCREENSHOT_BYTES })).toBeNull()
    expect(screenshotProblem({ type: 'image/png', size: MAX_SCREENSHOT_BYTES + 1 })).toMatch(/2 MB/)
    expect(screenshotProblem({ type: 'application/pdf', size: 10 })).toMatch(/image/i)
    expect(screenshotProblem({ type: 'image/svg+xml', size: 10 })).toMatch(/image/i) // SVG can carry scripts: not allowed
  })
})

describe('the CV', () => {
  const cv = {
    name: 'Aisha Bello', email: 'aisha@example.com', phone: '+2348012345678', location: 'Ilorin West, Kwara State, Nigeria', github: '', linkedin: '', summary: '',
    skills: ['Excel', 'SQL'], projects: [{ id: 'p1', title: 'Retail sales dashboard', bullets: ['Built a dashboard with four charts'], include: true }], certificates: ['Data Analysis, Àǹfààní (2026-12-18), ID ANF-7K3Q-9XPD'],
    education: [], experience: [], volunteering: [],
  }
  beforeEach(() => { answers['/api/build/cv'] = { cv, saved: false } })

  it('is pre-filled and the preview is a plain single-column CV with no tables or images', async () => {
    open('/build/cv')
    const preview = await screen.findByRole('article', { name: /cv preview/i })
    const text = preview.textContent ?? ''
    for (const part of ['Aisha Bello', 'aisha@example.com', '+2348012345678', 'Excel, SQL', 'Retail sales dashboard (practice project)', 'Built a dashboard with four charts', 'ANF-7K3Q-9XPD']) expect(text).toContain(part)
    expect(preview.querySelector('table, img, svg')).toBeNull()
    expect(text).not.toMatch(/experience|volunteering/i) // empty optional sections are left out, never invented
  })

  it('updates the preview as the learner edits, and saves', async () => {
    open('/build/cv')
    const preview = await screen.findByRole('article', { name: /cv preview/i })
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '' } })
    expect(preview.textContent).not.toContain('+2348012345678')
    fireEvent.change(screen.getByLabelText('Summary'), { target: { value: 'Learning data analysis in Ilorin.' } })
    expect(preview.textContent).toContain('Learning data analysis in Ilorin.')
    fireEvent.click(screen.getAllByRole('button', { name: /^save/i })[0])
    await waitFor(() => expect(calls.find((c) => c.path === '/api/build/cv')?.body).toMatchObject({ phone: '', summary: 'Learning data analysis in Ilorin.' }))
  })

  it('downloads as PDF through the print window', async () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    open('/build/cv')
    fireEvent.click(await screen.findByRole('button', { name: /download pdf/i }))
    expect(print).toHaveBeenCalled()
    expect(document.head.textContent).toContain('A4 portrait')
  })
})

describe('the public portfolio', () => {
  const base = {
    name: 'Aisha Bello', username: 'aisha', bio: 'I like data.', track: null, skills: [], projects: [], lessons_completed: 0, is_public: true, is_owner: false,
    headline: 'Aspiring data analyst', target_role: 'Data Analyst', links: { github: 'https://github.com/aisha', linkedin: null }, self_skills: ['Excel'],
    case_studies: [{ title: 'Retail sales dashboard', level: 'Beginner', client: 'A store (practice scenario, not a real company)', case_study: { problem: 'P1', tools: 'T1', what_i_did: 'W1', result: 'R1' }, repo_url: 'https://github.com/aisha/x', live_url: null, screenshot_url: null, approved_by_team: false, tools: [] }],
    certificates: [{ code: 'ANF-7K3Q-9XPD', track: 'Data Analysis', issued_at: '2026-12-18' }], contact: null,
  }
  it('shows headline, links, case studies and certificates, and no contact details by default', async () => {
    answers['/api/portfolio/aisha'] = base
    renderApp('/p/aisha')
    expect(await screen.findByText('Aspiring data analyst')).toBeTruthy()
    expect(screen.getByText('Retail sales dashboard')).toBeTruthy()
    expect(screen.getByText(/practice scenario, not a real company/i)).toBeTruthy()
    expect(screen.getByRole('link', { name: /check certificate anf-7k3q-9xpd/i }).getAttribute('href')).toBe('/verify/ANF-7K3Q-9XPD')
    expect(screen.getByRole('link', { name: 'GitHub' })).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/@example\.com|\+234/)
  })

  it('shows an email only when the learner chose to', async () => {
    answers['/api/portfolio/aisha'] = { ...base, contact: { email: 'aisha@example.com' } }
    renderApp('/p/aisha')
    expect(await screen.findByRole('link', { name: 'aisha@example.com' })).toBeTruthy()
  })

  it('a private portfolio is a clear "not available" page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Portfolio not found.' }), { status: 404 })))
    renderApp('/p/aisha')
    expect(await screen.findByText(/this portfolio is not available/i)).toBeTruthy()
  })
})

describe('the navigation', () => {
  it('has the four main places in the right order', async () => {
    open('/build')
    await screen.findByRole('heading', { level: 1, name: 'Build Portfolio' })
    const bar = screen.getAllByRole('navigation', { name: 'Main' })[0]
    expect(within(bar).getAllByRole('link').map((l) => l.textContent)).toEqual(['Learn', 'Build Portfolio', 'Opportunities', 'AI Guide'])
  })
})

describe('admin tabs for Phase 15', () => {
  beforeEach(() => {
    answers['/api/admin/check'] = { ok: true }
    answers['/api/admin/course'] = [{ slug: 'data-analysis', title: 'Data Analysis', videos: [{ id: 'v1', kind: 'main', youtube_id: 'PSNXoAs2FtQ', title: 'Data Analyst Bootcamp for Beginners', creator: 'freeCodeCamp.org', embeddable: true, watch_url: 'https://www.youtube.com/watch?v=PSNXoAs2FtQ', chapters: [{ id: 'c1', position: 1, title: 'Full course video', start_seconds: 0, summary: null, done: false }] }] }]
    answers['/api/admin/briefs'] = [{ ...brief('beginner', 'Retail sales dashboard'), is_verified: false, verified_at: null }]
    answers['/api/admin/portfolio-projects'] = [{ id: 'p1', learner: 'Aisha Bello', username: 'aisha', title: 'Food price trends', level: 'capstone', role: 'data-analyst', status: 'ready', repo_url: 'https://github.com/aisha/x', live_url: null, description: 'I analysed prices.', screenshot_url: null, review, admin_note: null, acceptance: ['Charts have titles'] }]
    answers['/api/admin/certificates'] = [{ id: 'k1', code: 'ANF-7K3Q-9XPD', full_name: 'Aisha Bello', track: 'Data Analysis', track_slug: 'data-analysis', issued_at: '2026-12-18', status: 'issued', valid: true, issued_by: 'Àǹfààní', signed_by: 'Faridat Akindele', signed_title: 'Founder', username: 'aisha', revoked_reason: null }]
    answers['/api/admin/stats'] = { impact: {}, attention: { drafts: [], draft_count: 0, closing_soon: [], needs_recheck: [], stale_after_days: 30, failed_messages: 0, submissions_to_review: 0 }, ai_usage: { requests_today: 0, from_backup_model: 0, daily_limit: null, left_after_last_call: null, backup_model_set: false }, services: {} }
  })
  const go = async (tab: RegExp) => {
    renderApp('/admin', loggedInAs(admin))
    fireEvent.click(await screen.findByRole('button', { name: tab }))
  }

  it('course videos: pasting a chapter list is read by the server, then saved with summaries', async () => {
    answers['/api/admin/course/parse-chapters'] = [{ title: 'Intro', start_seconds: 0 }, { title: 'Excel', start_seconds: 330 }]
    await go(/course videos/i)
    fireEvent.change(await screen.findByLabelText(/paste the chapter list/i), { target: { value: '0:00 Intro\n5:30 Excel' } })
    fireEvent.click(screen.getByRole('button', { name: /read the chapters/i }))
    fireEvent.change(await screen.findByLabelText('Chapter 2 summary'), { target: { value: 'Cells and formulas.' } })
    fireEvent.click(screen.getByRole('button', { name: /save chapters/i }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT' && c.path === '/api/admin/videos/v1/chapters')).toBeTruthy())
    expect(calls.find((c) => c.path === '/api/admin/videos/v1/chapters')?.body).toMatchObject({ chapters: [{ title: 'Intro', start_seconds: 0, summary: null }, { title: 'Excel', start_seconds: 330, summary: 'Cells and formulas.' }] })
  })

  it('briefs: an unverified brief is flagged as hidden from learners', async () => {
    await go(/project briefs/i)
    expect(await screen.findByText(/not verified: hidden from learners/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /check and edit/i }))
    expect(await screen.findByLabelText(/i opened every link and it works/i)).toBeTruthy()
  })

  it('capstones: the admin approves a submitted project and can correct or revoke a certificate', async () => {
    await go(/capstones and certificates/i)
    expect(await screen.findByText('Food price trends')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(calls.find((c) => c.path === '/api/admin/portfolio-projects/p1/decision')?.body).toMatchObject({ decision: 'approve' }))
    fireEvent.change(await screen.findByLabelText(/name on the certificate/i), { target: { value: 'Aisha F. Bello' } })
    fireEvent.click(screen.getByRole('button', { name: /correct name/i }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH' && c.path === '/api/admin/certificates/k1')?.body).toEqual({ full_name: 'Aisha F. Bello' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(calls.find((c) => c.path === '/api/admin/certificates/k1/revoke')).toBeTruthy())
  })
})
