// The iPhone and Android profiles against the production build, served like Vercel serves it. The rule being tested: a phone only ever talks to
// ONE site (the website's own address); /api/* is forwarded by vercel.json. No cross-site request, no cookie.
// Sign-up and login use a real Supabase test account (deleted afterwards: e2e/delete_test_users.py).

import { expect, test, type Page } from '@playwright/test'
import { logIn, logOut, shot, signUp } from './helpers'

const SITE = 'http://localhost:5190'

// Collects the address of every request the page makes. Supabase's login service and YouTube's player are the only other sites allowed.
function watchRequests(page: Page) {
  const seen: string[] = []
  page.on('request', (request) => seen.push(request.url()))
  return {
    otherSites: () =>
      seen.filter((u) => {
        const host = new URL(u).host
        return host !== 'localhost:5190' && !host.endsWith('.supabase.co') && !/youtube|ytimg|google|gstatic|data:/.test(host) && new URL(u).protocol.startsWith('http')
      }),
    api: () => seen.filter((u) => new URL(u).pathname.startsWith('/api/')),
  }
}

test('the demo starts and every API request stays on the website\'s own address', async ({ page }, info) => {
  const requests = watchRequests(page)
  await page.goto('/demo')
  await page.waitForURL('**/dashboard', { timeout: 60_000 })
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
  await expect(page.getByText('The demo could not start')).toHaveCount(0)
  expect(requests.api().length).toBeGreaterThan(2)
  expect(requests.api().every((u) => u.startsWith(`${SITE}/api/`))).toBe(true)
  expect(requests.otherSites(), 'a request went to another site').toEqual([])
  expect(await page.context().cookies()).toEqual([]) // nothing depends on cookies (third-party or otherwise)
  expect(await page.evaluate(() => document.cookie)).toBe('')
  await shot(page, info, 'phones-demo')
})

test('"Try the demo" on the landing page, then Restart demo, both work on a phone', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: /try the demo/i }).first().click()
  await page.waitForURL('**/dashboard', { timeout: 60_000 })
  await page.getByRole('button', { name: /restart demo/i }).click()
  await expect(page.getByText('35 of 70 chapters done')).toBeVisible({ timeout: 30_000 })
})

test('sign up, log out and log in work, still with no cross-site request and no cookie', async ({ page }, info) => {
  const requests = watchRequests(page)
  const email = await signUp(page, info)
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible({ timeout: 30_000 })
  await logOut(page)
  await logIn(page, email)
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /welcome, e2e/i })).toBeVisible()
  expect(requests.api().length).toBeGreaterThan(3)
  expect(requests.api().every((u) => u.startsWith(`${SITE}/api/`))).toBe(true)
  expect(requests.otherSites(), 'a request went to another site').toEqual([])
  expect(await page.context().cookies()).toEqual([])
  await shot(page, info, 'phones-login')
})

test('a wrong password shows a message on the phone', async ({ page }) => {
  await page.goto('/auth')
  await page.getByLabel('Email').fill('nobody.at.all@example.com')
  await page.getByLabel('Password').fill('Wrong-Password-1!')
  await page.locator('form button[type=submit]').click()
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password.')
})

test('if the forwarding is missing or broken (an HTML page comes back), the demo still starts through the backend address', async ({ page }) => {
  // Same-site requests get Vercel's HTML page, as if vercel.json had no /api rule.
  await page.route((url) => url.origin === SITE && url.pathname.startsWith('/api/'), (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><body>index</body></html>' }),
  )
  const direct: string[] = []
  page.on('request', (r) => { if (r.url().startsWith('http://localhost:8100/api/')) direct.push(r.url()) })
  await page.goto('/demo')
  await page.waitForURL('**/dashboard', { timeout: 60_000 })
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
  expect(direct.length).toBeGreaterThan(0)
})

test('a Vercel gateway error (504 HTML) is survived the same way', async ({ page }) => {
  await page.route((url) => url.origin === SITE && url.pathname.startsWith('/api/'), (route) =>
    route.fulfill({ status: 504, contentType: 'text/html', body: '<h1>504 gateway timeout</h1>' }),
  )
  await page.goto('/demo')
  await page.waitForURL('**/dashboard', { timeout: 60_000 })
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
})
