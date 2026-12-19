// The demo: "Try the demo" and /demo log in as Aisha (Demo); every visitor gets a private copy; Restart demo resets it.

import { expect, test } from '@playwright/test'
import { API, apiAs, demoNote, expectNoSidewaysScroll, shot, startDemo } from './helpers'

test('the landing page loads and "Try the demo" logs in as Aisha (Demo)', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'landing')
  await page.getByRole('link', { name: /try the demo/i }).first().click()
  await page.waitForURL('**/dashboard', { timeout: 30_000 })
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
  await expect(page.getByText(/you’re viewing a demo account|you're viewing a demo account/i)).toBeVisible()
  await shot(page, info, 'demo-dashboard')
})

test('/demo goes straight to the demo dashboard, and the demo copy is remembered on refresh', async ({ page }) => {
  await startDemo(page)
  const first = await demoNote(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: /welcome, aisha/i })).toBeVisible()
  expect((await demoNote(page)).userId).toBe(first.userId) // the same copy, not a new one
})

test('two browsers get two separate copies', async ({ browser }) => {
  const one = await browser.newContext()
  const two = await browser.newContext()
  const a = await one.newPage()
  const b = await two.newPage()
  await startDemo(a)
  await startDemo(b)
  const noteA = await demoNote(a)
  const noteB = await demoNote(b)
  expect(noteA.userId).not.toBe(noteB.userId)
  // Something done in copy A (tick one more chapter) never shows in copy B.
  const state = await apiAs(a, noteA.token, 'GET', '/api/me/learning')
  const next = state.json.chapters.next.id
  expect((await apiAs(a, noteA.token, 'PUT', `/api/chapters/${next}/progress`, { done: true })).status).toBe(200)
  expect((await apiAs(a, noteA.token, 'GET', '/api/me/learning')).json.chapters.done).toBe(36)
  expect((await apiAs(b, noteB.token, 'GET', '/api/me/learning')).json.chapters.done).toBe(35)
  await one.close()
  await two.close()
})

test('Restart demo gives a fresh copy with the progress reset', async ({ page }, info) => {
  await startDemo(page)
  const before = await demoNote(page)
  const next = (await apiAs(page, before.token, 'GET', '/api/me/learning')).json.chapters.next.id
  await apiAs(page, before.token, 'PUT', `/api/chapters/${next}/progress`, { done: true })
  await page.reload()
  await expect(page.getByText('36 of 70 chapters done')).toBeVisible()
  await page.getByRole('button', { name: /restart demo/i }).click()
  await expect(page.getByText('35 of 70 chapters done')).toBeVisible({ timeout: 30_000 })
  const after = await demoNote(page)
  expect(after.userId).not.toBe(before.userId)
  expect((await apiAs(page, before.token, 'GET', '/api/me')).status).toBe(401) // the old copy is gone
  await shot(page, info, 'demo-restarted')
})

test('the demo account cannot reach the admin area', async ({ page }) => {
  await startDemo(page)
  const note = await demoNote(page)
  expect((await apiAs(page, note.token, 'GET', '/api/admin/check')).status).toBeGreaterThanOrEqual(401)
  expect(API).toContain('localhost')
})
