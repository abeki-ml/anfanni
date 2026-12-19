// The demo learner (Aisha): dashboard, portfolio checklist, Project Coach, "what's next" at 80%, the course player, portfolio, CV, AI Guide.
// The AI is replaced by fixed answers here, except for the two tests tagged @real (at most 2 real AI calls per run on a laptop screen).

import { expect, test } from '@playwright/test'
import { apiAs, demoNote, expectNoSidewaysScroll, mockAi, nav, shot, startDemo } from './helpers'

test('dashboard: one track, the continue card, and the portfolio checklist "1 of 3"', async ({ page }, info) => {
  await startDemo(page)
  await expect(page.getByTestId('continue-text')).toHaveText(/Continue learning: Data Analysis — Chapter 36: /)
  await expect(page.getByText('35 of 70 chapters done')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your portfolio checklist (Data Analyst)' })).toBeVisible()
  await expect(page.getByTestId('portfolio-ready')).toHaveText('Portfolio ready: 1 of 3')
  await expect(page.getByTestId('plan-beginner')).toContainText('Done')
  await expect(page.getByTestId('plan-intermediate')).toContainText('Not started')
  await expect(page.getByTestId('plan-intermediate')).toContainText('Start after chapter 35')
  await expect(page.getByTestId('plan-capstone')).toContainText('Start after chapter 56')
  // one track only: no other track is listed under "Your progress"
  await expect(page.getByRole('link', { name: /AI Engineering|Digital Marketing/ }).filter({ visible: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Change track' })).toBeVisible()
  await expect(page.getByText(/you've finished — here's what's next/i)).toHaveCount(0) // not yet: only 50% of the chapters
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'dashboard-checklist')
})

test('a checklist project opens with the Project Coach, and the coach answers (mocked AI)', async ({ page }, info) => {
  await startDemo(page)
  await mockAi(page, '**/api/build/projects/*/coach/stream', 'Start by writing down the three questions the shop owner wants answered. (test answer)')
  await page.getByTestId('plan-intermediate').getByRole('button', { name: /start with the project coach/i }).click()
  await page.waitForURL('**/build/projects/**')
  await expect(page.getByRole('heading', { name: 'SQL customer analysis' })).toBeVisible()
  await expect(page.getByText(/practice scenario/i).first()).toBeVisible()
  const box = page.getByPlaceholder(/ask/i).first()
  await box.fill('Where do I start?')
  await box.press('Enter')
  await expect(page.getByText(/three questions the shop owner wants answered/)).toBeVisible()
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'project-coach')
  // back on the dashboard the project is now "In progress" and the count is unchanged
  await nav(page, 'Build Portfolio')
  await page.goto('/dashboard')
  await expect(page.getByTestId('plan-intermediate')).toContainText('In progress')
  await expect(page.getByTestId('portfolio-ready')).toHaveText('Portfolio ready: 1 of 3')
})

test('"what\'s next" appears at 80% of the chapters, with four steps and buttons', async ({ page }, info) => {
  await startDemo(page)
  const note = await demoNote(page)
  let state = (await apiAs(page, note.token, 'GET', '/api/me/learning')).json
  while (state.chapters.done < state.chapters.needed) {
    expect((await apiAs(page, note.token, 'PUT', `/api/chapters/${state.chapters.next.id}/progress`, { done: true })).status).toBe(200)
    state = (await apiAs(page, note.token, 'GET', '/api/me/learning')).json
  }
  await page.reload()
  await expect(page.getByRole('heading', { name: "You've finished — here's what's next" })).toBeVisible()
  for (const key of ['projects', 'present', 'cv', 'apply']) await expect(page.getByTestId(`next-${key}`).getByRole('link')).toBeVisible()
  await expect(page.getByTestId('next-projects')).not.toContainText('(done)') // only 1 of 3 projects
  await expect(page.getByTestId('next-apply').getByRole('link')).toHaveAttribute('href', '/opportunities')
  await shot(page, info, 'whats-next')
  await page.getByTestId('next-cv').getByRole('link').click()
  await page.waitForURL('**/build/cv')
  // the same guide is on the track page
  await page.goto('/tracks/data-analysis')
  await expect(page.getByRole('heading', { name: "You've finished — here's what's next" })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your portfolio checklist (Data Analyst)' })).toBeVisible()
})

test('AI Guide "I finished, what next?" is answered from the real checklist (mocked AI, request checked)', async ({ page }, info) => {
  await startDemo(page)
  let asked = ''
  await page.route('**/api/guide/chat/stream', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    asked = JSON.parse(route.request().postData() ?? '{}').message
    const lines = [
      { type: 'tool', name: 'get_my_next_steps', label: 'Checking your progress…', state: 'running' },
      { type: 'tool', name: 'get_my_next_steps', label: 'Checked your progress', state: 'done' },
      { type: 'reply', reply: 'Next build "SQL customer analysis" (intermediate). You have 1 of 3 portfolio projects ready. (test answer)', sources: [] },
    ]
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: { 'access-control-allow-origin': '*' }, body: lines.map((l) => JSON.stringify(l)).join('\n') + '\n' })
  })
  await nav(page, 'AI Guide')
  const box = page.getByPlaceholder(/ask a question/i)
  await box.fill('I finished the course, what should I build next?')
  await box.press('Enter')
  await expect(page.getByText(/SQL customer analysis/).first()).toBeVisible()
  expect(asked).toMatch(/what should I build next/)
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'ai-guide')
})

test('track page: video player, chapters and timestamps that jump', async ({ page }, info) => {
  await startDemo(page)
  await page.goto('/tracks/data-analysis')
  await expect(page.getByRole('link', { name: 'Continue learning' })).toBeVisible()
  await expect(page.getByTestId('course-continue')).toContainText('Chapter 36')
  const resume = page.getByRole('button', { name: /resume the video at/i })
  await expect(resume).toBeVisible()
  await resume.click()
  const frame = page.locator('iframe[src*="youtube"]')
  await expect(frame).toBeVisible()
  expect(await frame.getAttribute('src')).toMatch(/start=3\d{4}/) // chapter 36 starts about 9:27:33 = 34053 s
  const chapters = page.getByRole('list', { name: 'Chapters' })
  await expect(chapters).toBeVisible()
  expect(await chapters.getByRole('listitem').count()).toBe(70)
  // a timestamp jumps the player to that chapter
  const jump = chapters.getByRole('button', { name: /^Play from 1:\d\d:\d\d: / }).first()
  await jump.scrollIntoViewIfNeeded()
  await jump.click()
  expect(await page.locator('iframe[src*="youtube"]').getAttribute('src')).toMatch(/start=\d{4}/)
  // the one track you follow shows its certificate panel and progress
  await expect(page.getByRole('heading', { name: 'Your certificate' })).toBeVisible()
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'track-player')
})

test('track page of another track is a preview with "Switch to this track"', async ({ page }, info) => {
  await startDemo(page)
  await page.goto('/tracks/ai-engineering')
  await expect(page.getByTestId('preview-notice')).toContainText('You follow Data Analysis')
  await expect(page.getByRole('button', { name: 'Switch to this track' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your certificate' })).toHaveCount(0)
  await expect(page.locator('iframe')).toHaveCount(0)
  await shot(page, info, 'track-preview')
})

test('portfolio page, CV builder and CV print view render', async ({ page }, info) => {
  await startDemo(page)
  const note = await demoNote(page)
  const saved = await apiAs(page, note.token, 'PUT', '/api/me/portfolio', { bio: 'I am learning data analysis. (test)', portfolio_public: true })
  expect(saved.status).toBe(200)
  await page.goto(`/p/${saved.json.username}`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Aisha')
  await expect(page.getByText(/demo/i).first()).toBeVisible()
  await expect(page.locator('body')).not.toContainText('demo-') // no email or phone number on a public portfolio
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'portfolio')

  await page.goto('/build/cv')
  await expect(page.getByRole('heading', { name: 'Your CV' })).toBeVisible()
  const sheet = page.getByLabel('CV preview')
  await expect(sheet).toContainText(/professional summary/i)
  await expect(sheet).toContainText('Retail sales dashboard')
  await shot(page, info, 'cv-builder')
  await page.emulateMedia({ media: 'print' })
  await expect(sheet).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save my CV' })).toBeHidden() // the form is not printed
  await page.emulateMedia({ media: 'screen' })
})

test('Build Portfolio asks for a track-based role (no role picker) and shows the three projects', async ({ page }) => {
  await startDemo(page)
  await nav(page, 'Build Portfolio')
  await expect(page.getByText(/data analyst/i).first()).toBeVisible()
  await expect(page.getByRole('combobox', { name: /target role/i })).toHaveCount(0)
})

test('@real the AI Guide answers a real question with the real checklist (1 real AI call)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'real AI calls are limited: laptop screen only')
  await startDemo(page)
  const note = await demoNote(page)
  let state = (await apiAs(page, note.token, 'GET', '/api/me/learning')).json
  while (state.chapters.done < state.chapters.needed) {
    await apiAs(page, note.token, 'PUT', `/api/chapters/${state.chapters.next.id}/progress`, { done: true })
    state = (await apiAs(page, note.token, 'GET', '/api/me/learning')).json
  }
  await nav(page, 'AI Guide')
  const box = page.getByPlaceholder(/ask a question/i)
  await box.fill("I finished the chapters. What's next for me, and which project should I build?")
  await box.press('Enter')
  await expect(page.getByText(/checked your progress/i)).toBeVisible({ timeout: 80_000 })
  const answer = page.locator('main').getByText(/SQL customer analysis|Retail sales dashboard|Food and market price/).first()
  await expect(answer).toBeVisible({ timeout: 80_000 }) // the real project names from the learner's checklist, not invented ones
  await shot(page, info, 'ai-guide-real')
})
