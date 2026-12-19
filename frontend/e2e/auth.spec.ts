// Sign up and log in with a REAL test account in Supabase (deleted afterwards: e2e/delete_test_users.py), including the situations that used to
// send people back to the login page with no message: a leftover demo copy, a slow server, an unreachable server, a failed download.

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { expectNoSidewaysScroll, logIn, logOut, PASSWORD, shot, signUp } from './helpers'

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

test('sign up with a slow server still ends on the dashboard, with no "profile not saved" message', async ({ browserName: _browser }, info) => {
  // The profile save takes 3 seconds (a server that is waking up). Nothing may jump to the dashboard before it is saved.
  await page.route('**/api/me', async (route) => {
    if (route.request().method() === 'PUT') await new Promise((done) => setTimeout(done, 3000))
    await route.fallback()
  })
  email = await signUp(page, info)
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(/profile is not saved yet/i)).toHaveCount(0)
  await expect(page.getByText(/something went wrong/i)).toHaveCount(0)
  await page.unroute('**/api/me')
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'auth-signed-up')
})

test('the session survives a refresh, and log out then log in reaches the dashboard', async ({ browserName: _browser }, info) => {
  await page.reload()
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible()
  await logOut(page)
  await logIn(page, email)
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible()
  await shot(page, info, 'auth-logged-in')
})

test('a wrong password shows a message and stays on the login page', async ({ browserName: _browser }, info) => {
  await logOut(page)
  await logIn(page, email, 'Wrong-Password-1!')
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password.')
  expect(new URL(page.url()).pathname).toBe('/auth')
  await shot(page, info, 'auth-wrong-password')
})

test('logging in with a demo copy left over in the browser gives the real account, not the demo', async ({ browserName: _browser }, info) => {
  await page.goto('/demo')
  await page.waitForURL('**/dashboard')
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
  await page.goto('/auth') // straight to the login page, with the demo still in the browser
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible()
  await page.waitForTimeout(2500) // the demo copy's late answers must not undo the login
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Demo account' })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('anfanni-demo'))).toBeNull()
  await shot(page, info, 'auth-after-demo')
})

test('logged in but the server cannot be reached: a clear message on screen, never a silent return to the login page', async ({ browserName: _browser }, info) => {
  await page.route('**/api/me', (route) => route.abort('failed'))
  await page.goto('/dashboard')
  await expect(page.getByText(/you are logged in, but we could not load your account/i)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/could not reach the server \(/i)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/dashboard')
  await shot(page, info, 'auth-server-unreachable')
  await page.unroute('**/api/me')
  await page.getByRole('button', { name: /try again/i }).click()
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible({ timeout: 30_000 }) // and Try again works once the server answers
})

test('the login library failing to download shows a message, and the next try works', async ({ browserName: _browser }, info) => {
  await logOut(page)
  await page.addInitScript(() => localStorage.removeItem('anfanni-demo'))
  await page.route('**/*supabase*js*', (route) => route.abort('failed'))
  await page.goto('/auth')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.locator('form button[type=submit]').click()
  await expect(page.getByRole('alert')).toContainText(/could not reach the login service/i)
  await shot(page, info, 'auth-library-failed')
  await page.unroute('**/*supabase*js*')
  await page.locator('form button[type=submit]').click() // same form, second try
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible()
})
