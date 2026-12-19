// Shared helpers for the browser tests.

import { appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const API = process.env.E2E_API_URL ?? 'http://localhost:8100'
export const PASSWORD = 'E2e-Test-Pass-9137!'
const USERS_FILE = path.join(HERE, '.test-users.txt') // every account the tests create is written here, so it can be deleted afterwards

/** A screenshot named after the screen: e2e/screenshots/desktop-dashboard.png or phone-dashboard.png. */
export async function shot(page: Page, info: TestInfo, name: string) {
  await page.waitForTimeout(300) // let animations finish
  await page.screenshot({ path: path.join(HERE, 'screenshots', `${info.project.name}-${name}.png`), fullPage: true })
}

/** Opens the demo and waits for the dashboard of "Aisha (Demo)". */
export async function startDemo(page: Page) {
  await page.goto('/demo')
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
}

export async function demoNote(page: Page): Promise<{ token: string; userId: string }> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('anfanni-demo') ?? 'null'))
}

/** Sign up through the real form. The email is a throwaway address that is recorded for clean-up. */
export async function signUp(page: Page, info: TestInfo) {
  const email = `anfanni.e2e.${info.project.name}.${Date.now()}@example.com`
  appendFileSync(USERS_FILE, email + '\n')
  await page.goto('/auth?mode=signup')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByLabel('Full name').fill('E2E Test Learner')
  await page.getByLabel('Age range').selectOption({ index: 1 })
  await page.getByLabel('Highest education').selectOption({ index: 1 })
  await page.getByLabel(/privacy notice/i).check()
  await page.locator('form button[type=submit]').click()
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  return email
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/auth')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.locator('form button[type=submit]').click()
}

/** Log out from the profile page (works the same on a laptop and a phone). */
export async function logOut(page: Page) {
  await page.goto('/profile')
  await page.getByRole('button', { name: /log out/i }).click()
  await page.waitForURL((url) => url.pathname === '/' || url.pathname === '/auth', { timeout: 15_000 })
}

/** Click a link of the main navigation, whichever of the sidebar (laptop) or the bottom bar (phone) is on screen. */
export async function nav(page: Page, name: string) {
  await page.getByRole('link', { name, exact: true }).filter({ visible: true }).first().click()
}

/** Every picture on the page that is meant to be visible has really loaded (no broken-image icon). */
export async function expectNoBrokenImages(page: Page) {
  await page.waitForLoadState('networkidle')
  const broken = await page.locator('img:visible').evaluateAll((images) =>
    (images as HTMLImageElement[]).filter((img) => !(img.complete && img.naturalWidth > 0)).map((img) => img.src),
  )
  expect(broken, `broken pictures: ${broken.join(', ')}`).toEqual([])
}

/** The page never needs sideways scrolling (important on a 375 px phone). */
export async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, 'the page is wider than the screen').toBeLessThanOrEqual(1)
}

/** Calls the backend as the person in the browser (demo copy), with their own token. */
export async function apiAs(page: Page, token: string, method: string, url: string, body?: unknown) {
  const response = await page.request.fetch(`${API}${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, data: body as object | undefined })
  return { status: response.status(), json: await response.json().catch(() => null) }
}

/** Make an account an admin (the only way: the same command the README uses), against the test database. */
export function makeAdmin(email: string) {
  const backend = path.join(HERE, '..', '..', 'backend')
  execFileSync(path.join(backend, '.venv', 'bin', 'python'), ['-m', 'app.make_admin', email], {
    cwd: backend,
    env: { ...process.env, DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgresql+psycopg://postgres:e2e@localhost:55432/e2e' },
    stdio: 'pipe',
  })
}

/** Replace the AI by a fixed answer. A tool line is sent first, like the real server does. */
export async function mockAi(page: Page, pattern: string, reply: string, tool?: { name: string; label: string }) {
  await page.route(pattern, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback()
    const lines = []
    if (tool) lines.push({ type: 'tool', name: tool.name, label: tool.label, state: 'running' }, { type: 'tool', name: tool.name, label: tool.label, state: 'done' })
    lines.push({ type: 'reply', reply, sources: [] })
    await route.fulfill({ status: 200, contentType: 'application/x-ndjson', headers: { 'access-control-allow-origin': '*' }, body: lines.map((l) => JSON.stringify(l)).join('\n') + '\n' })
  })
}

export function visible(locator: Locator) {
  return locator.filter({ visible: true })
}
