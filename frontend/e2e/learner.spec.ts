// A real account (Supabase sign-up): sign up, start a track, make progress, leave and come back, log out and in, change track,
// talk to a mentor (the WhatsApp link is checked, never opened), and the admin area. The test account is deleted afterwards
// (e2e/delete_test_users.py reads e2e/.test-users.txt).

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { API, apiAs, expectNoSidewaysScroll, logIn, logOut, makeAdmin, nav, PASSWORD, shot, signUp } from './helpers'

test.describe.configure({ mode: 'serial' })

let context: BrowserContext
let page: Page
let email = ''

test.beforeAll(async ({ browser }, info) => {
  const use = info.project.use
  context = await browser.newContext({ viewport: use.viewport, isMobile: use.isMobile, hasTouch: use.hasTouch, deviceScaleFactor: use.deviceScaleFactor })
  page = await context.newPage()
})
test.afterAll(async () => {
  await context.close()
})

const supabaseToken = () =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith('-auth-token'))
    return key ? (JSON.parse(localStorage.getItem(key)!).access_token as string) : ''
  })

const continueText = () => page.getByTestId('continue-text')

test('sign up with a new test email lands on the dashboard, which asks for a track', async ({ browserName: _browser }, info) => {
  email = await signUp(page, info)
  await expect(page.getByRole('heading', { name: /welcome/i })).toBeVisible()
  await expect(page.getByText('Choose your track')).toBeVisible()
  await expect(page.getByRole('heading', { name: /portfolio checklist/i })).toHaveCount(0) // no track yet, no checklist
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'signup-dashboard')
})

test('Start learning saves the track; progress and the video position survive navigation, refresh and logout/login', async ({ browserName: _browser }, info) => {
  await page.goto('/tracks')
  await page.getByRole('link', { name: /Data Analysis/ }).first().click()
  await page.waitForURL('**/tracks/data-analysis')
  await page.getByRole('button', { name: 'Start learning' }).click()
  await expect(page.getByRole('link', { name: 'Continue learning' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start learning' })).toHaveCount(0)
  // the server knows it at once (not only this browser)
  const token = await supabaseToken()
  expect((await apiAs(page, token, 'GET', '/api/me/learning')).json.active_track.slug).toBe('data-analysis')

  // mark three chapters as done
  const boxes = page.getByRole('checkbox', { name: /^Done: / })
  for (let i = 0; i < 3; i++) {
    await boxes.nth(i).scrollIntoViewIfNeeded()
    await boxes.nth(i).click()
    await expect(page.getByText(new RegExp(`^${i + 1} of 70 chapters done|${i + 1} of 70 chapters`)).first()).toBeVisible()
  }
  // a video position (the player saves it about every 15 s; here we save one directly, as the player would)
  const learning = (await apiAs(page, token, 'GET', '/api/me/learning')).json
  expect(learning.chapters.done).toBe(3)
  expect((await apiAs(page, token, 'PUT', `/api/videos/${learning.chapters.video_id}/position`, { seconds: 754 })).status).toBe(200)

  // go to Opportunities and back to Learn
  await nav(page, 'Opportunities')
  await expect(page.getByRole('heading', { name: 'Opportunities', level: 1 })).toBeVisible()
  await nav(page, 'Learn')
  await expect(continueText()).toHaveText(/^Continue learning: Data Analysis — Chapter 4: /)
  await expect(page.getByText(/3 of 70 chapters done · your video resumes at 12:34/)).toBeVisible()
  await shot(page, info, 'learn-continue')

  // refresh
  await page.reload()
  await expect(continueText()).toHaveText(/Chapter 4: /)
  await page.goto('/tracks/data-analysis')
  await expect(page.getByRole('button', { name: /resume the video at 12:34/i })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start learning' })).toHaveCount(0)
})

test('a wrong password shows an error; after logout and login everything is still there', async ({ browserName: _browser }, info) => {
  await logOut(page)
  await logIn(page, email, 'Wrong-Password-1!')
  await expect(page.getByRole('alert')).toContainText(/invalid|incorrect|wrong|could not/i)
  await shot(page, info, 'wrong-password')
  await logIn(page, email)
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(continueText()).toHaveText(/Continue learning: Data Analysis — Chapter 4: /)
  await page.goto('/tracks')
  await expect(continueText()).toHaveText(/Chapter 4: /)
  await expect(page.getByText('Your track')).toBeVisible()
  // "another device": a brand-new browser, same login
  const other = await context.browser()!.newContext()
  const phone = await other.newPage()
  await logIn(phone, email)
  await phone.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(phone.getByTestId('continue-text')).toHaveText(/Chapter 4: /)
  await other.close()
})

test('the checklist and role follow the track; changing track asks first, hides the old progress and gives it back exactly', async ({ browserName: _browser }, info) => {
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Your portfolio checklist (Data Analyst)' })).toBeVisible()
  await expect(page.getByTestId('portfolio-ready')).toHaveText('Portfolio ready: 0 of 3')
  await expect(page.getByTestId('plan-beginner')).toContainText('Start after chapter 18') // 25% of 70 chapters, rounded up
  await shot(page, info, 'checklist-new-learner')

  await page.getByRole('link', { name: 'Change track' }).click()
  await page.getByRole('link', { name: /AI Engineering/ }).first().click()
  await expect(page.getByTestId('preview-notice')).toContainText('This is a preview of AI Engineering')
  await expect(page.locator('iframe')).toHaveCount(0)
  await page.getByRole('button', { name: 'Switch to this track' }).click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText(/saved but hidden/i)
  await shot(page, info, 'change-track-dialog')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect((await apiAs(page, await supabaseToken(), 'GET', '/api/me/learning')).json.active_track.slug).toBe('data-analysis') // cancelling changed nothing
  await page.getByRole('button', { name: 'Switch to this track' }).click()
  await page.getByRole('button', { name: /yes, switch to ai engineering/i }).click()
  await expect(page.getByRole('link', { name: 'Continue learning' })).toBeVisible()

  await page.goto('/dashboard')
  await expect(continueText()).toHaveText(/Continue learning: AI Engineering — Chapter 1: /)
  await expect(page.getByRole('heading', { name: /Your portfolio checklist \(AI Engineer\)/ })).toBeVisible()
  await expect(page.getByText('Data Analysis')).toHaveCount(0) // the old track is not shown anywhere on the dashboard
  await shot(page, info, 'dashboard-ai-engineering')

  await page.goto('/tracks/data-analysis') // the old track is now a preview, with no progress shown
  await expect(page.getByTestId('preview-notice')).toBeVisible()
  await page.getByRole('button', { name: 'Switch to this track' }).click()
  await page.getByRole('button', { name: /yes, switch to data analysis/i }).click()
  await page.goto('/dashboard')
  await expect(continueText()).toHaveText(/Continue learning: Data Analysis — Chapter 4: /) // exactly where she stopped
  await expect(page.getByText(/3 of 70 chapters done · your video resumes at 12:34/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Your portfolio checklist (Data Analyst)' })).toBeVisible()
})

test('Talk to a mentor produces a wa.me link (checked, never opened)', async ({ browserName: _browser }, info) => {
  await page.addInitScript(() => {
    ;(window as unknown as { __opened: string[] }).__opened = []
    window.open = ((url?: string | URL) => {
      ;(window as unknown as { __opened: string[] }).__opened.push(String(url))
      return null
    }) as typeof window.open
  })
  await page.goto('/guide')
  await page.getByRole('button', { name: /talk to a mentor/i }).click()
  await expect(page.getByText(/helps with|available:/i).first()).toBeVisible()
  await page.getByRole('button', { name: 'Chat on WhatsApp' }).click()
  const open = page.getByRole('link', { name: /open whatsapp/i })
  await expect(open).toBeVisible()
  const href = (await open.getAttribute('href')) ?? ''
  expect(href).toMatch(/^https:\/\/wa\.me\/\d{8,15}\?text=/)
  expect(decodeURIComponent(href)).toMatch(/data analysis/i) // the short note names her track
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)
  expect(opened.every((u) => u.startsWith('https://wa.me/'))).toBe(true)
  await shot(page, info, 'mentor')
})

test('Admin: refused for a learner; after the admin command the overview loads and demo copies are not counted', async ({ browserName: _browser }, info) => {
  await page.goto('/admin')
  await expect(page.getByText(/not allowed/i).first()).toBeVisible()
  makeAdmin(email)
  // The server remembers a person's role for up to 30 seconds (a speed-up by design), so the new role shows within that time.
  await expect(async () => {
    await page.reload()
    await expect(page.getByText('Impact so far')).toBeVisible({ timeout: 4_000 })
  }).toPass({ timeout: 60_000, intervals: [3_000] })
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible()
  const token = await supabaseToken()
  const before = (await apiAs(page, token, 'GET', '/api/admin/stats')).json.impact.users
  for (let i = 0; i < 3; i++) await page.request.post(`${API}/api/demo/start`, { data: {} }) // three visitors try the demo
  const after = (await apiAs(page, token, 'GET', '/api/admin/stats')).json.impact.users
  expect(after).toBe(before) // demo copies never count as learners
  await page.reload()
  await expect(page.getByText('Learners', { exact: true }).first()).toBeVisible()
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'admin-overview')
  expect(PASSWORD.length).toBeGreaterThan(8)
})
