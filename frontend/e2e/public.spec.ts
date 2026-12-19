// Pages anyone can open: opportunities, events, certificate check and print view. Pictures never broken, source and official link always shown.

import { expect, test } from '@playwright/test'
import { API, apiAs, demoNote, expectNoBrokenImages, expectNoSidewaysScroll, shot, startDemo } from './helpers'

test('Opportunities: every item shows its source and an official link; pictures load or a clean placeholder shows', async ({ page }, info) => {
  await page.goto('/opportunities')
  await expect(page.getByRole('heading', { name: 'Opportunities', level: 1 })).toBeVisible()
  await expect(page.getByText(/not manually verified/i)).toBeVisible() // REQUIRE_VERIFICATION is off: the page says so
  const cards = page.locator('main li').filter({ hasText: /^Source:|Source:/ })
  await expect(cards.first()).toBeVisible()
  const count = await cards.count()
  expect(count).toBeGreaterThan(5)
  for (let i = 0; i < count; i++) {
    const card = cards.nth(i)
    await expect(card.getByText(/^Source:/)).toBeVisible()
    const link = card.getByRole('link').filter({ hasText: /official site|register|apply|official/i }).first()
    await expect(link).toHaveAttribute('href', /^https?:\/\//)
  }
  await expect(page.getByText(/^Verified$/)).toHaveCount(0) // no "Verified" badge unless a person really verified the item
  await expectNoBrokenImages(page)
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'opportunities')
})

test('Opportunities: past and closed items are hidden', async ({ page }) => {
  const list: { title: string; deadline: string | null; status: string }[] = await (await page.request.get(`${API}/api/opportunities`)).json()
  const today = new Date().toISOString().slice(0, 10)
  expect(list.length).toBeGreaterThan(5)
  for (const item of list) {
    expect(['open', 'upcoming', 'watch']).toContain(item.status) // never "closed" or "past"
    if (item.deadline) expect(item.deadline >= today, `${item.title} closed on ${item.deadline}`).toBe(true)
  }
  await page.goto('/opportunities')
  for (const item of list.slice(0, 3)) await expect(page.getByText(item.title, { exact: true }).first()).toBeVisible()
})

test('Events: source, official link, no past events, pictures fine', async ({ page }, info) => {
  await page.goto('/opportunities?tab=events')
  await expect(page.getByText('Kwara AI Summit 2.0').first()).toBeVisible()
  const cards = page.locator('main li').filter({ hasText: 'Source:' })
  await expect(cards.first()).toBeVisible()
  const count = await cards.count()
  expect(count).toBeGreaterThan(2)
  for (let i = 0; i < count; i++) {
    const card = cards.nth(i)
    await expect(card.getByText(/^Source:/)).toBeVisible()
    await expect(card.locator('a[href^="http"]').first()).toHaveAttribute('target', '_blank') // an official link that opens the organiser's own page
  }
  const answer: { dated: { title: string; event_end?: string | null; event_start?: string | null }[] } = await (await page.request.get(`${API}/api/events`)).json()
  const now = new Date().toISOString()
  for (const e of answer.dated) expect((e.event_end ?? e.event_start ?? now) >= now, `${e.title} is in the past`).toBe(true)
  await expectNoBrokenImages(page)
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'events')
})

test('Low-data mode hides the pictures', async ({ page }) => {
  await page.goto('/opportunities')
  await page.getByLabel(/low-data mode/i).check()
  await expect(page.locator('article img:visible')).toHaveCount(0)
})

test('The certificate print view and the public check page work', async ({ page }, info) => {
  await startDemo(page)
  const note = await demoNote(page)
  const certs = (await apiAs(page, note.token, 'GET', '/api/me/certificates')).json as { code: string }[]
  const code = certs[0].code
  await page.goto(`/certificates/${code}`)
  await expect(page.getByText(code).first()).toBeVisible()
  await expect(page.getByText(/aisha \(demo\)/i).first()).toBeVisible()
  await expectNoSidewaysScroll(page)
  await shot(page, info, 'certificate')
  await page.emulateMedia({ media: 'print' }) // what the printer / "Save as PDF" sees
  await expect(page.getByText(code).first()).toBeVisible()
  await expect(page.locator('nav, aside').filter({ visible: true })).toHaveCount(0) // no menus on paper
  await page.emulateMedia({ media: 'screen' })
  // /verify works for a visitor with no login (a new browser page without the demo note)
  const visitor = await page.context().browser()!.newContext()
  const open = await visitor.newPage()
  await open.goto(`/verify/${code}`, { waitUntil: 'domcontentloaded' }).catch(() => undefined)
  await open.goto(`http://localhost:5180/verify/${code}`)
  await expect(open.getByText(/valid|genuine|verified/i).first()).toBeVisible()
  await expect(open.getByText(/demo/i).first()).toBeVisible() // a demo certificate says so
  await shot(open, info, 'verify')
  await open.goto('http://localhost:5180/verify/ANF-NOPE-0000')
  await expect(open.getByText(/not found|no certificate|not valid|could not find/i).first()).toBeVisible()
  await visitor.close()
})
