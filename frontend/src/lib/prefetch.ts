// "Get ready before the click": when a finger touches (or the mouse hovers over) a link, start downloading the page's
// code and its data, so that by the time the click lands the page can appear at once.
//
// One listener on the whole document handles every link on the site (menus, cards, "Continue learning", links in
// lessons...), so no page has to remember to do it. A wrong guess costs a little data and nothing else: the answers
// are only kept in memory (see useLoad.ts) and a failed guess is ignored.

import {
  getCommunities, getDashboard, getEvents, getLesson, getMatches, getOpportunities, getOpportunity, getProject, getRoadmap, getTrack, getTracks,
} from './api'
import { pages } from './lazyPages'
import { prefetchLoad } from './useLoad'

// The names that tie a prefetch to the page that will use the answer. They must match what the pages pass to useLoad.
export const CACHE = {
  tracks: 'tracks',
  track: 'track',
  lesson: 'lesson',
  dashboard: 'dashboard',
  eventsWeek: 'events-week',
  roadmap: 'roadmap',
  matches: 'matches',
  opportunities: 'opportunities',
  opportunity: 'opportunity',
  events: 'events',
  communities: 'communities',
  project: 'project',
} as const

// Set by AuthProvider. Pages whose data needs a login are only prefetched for someone who is logged in.
let loggedIn = false
export const setLoggedIn = (value: boolean) => {
  loggedIn = value
}
export const isLoggedIn = () => loggedIn

const swallow = () => undefined
const RECENT_MS = 20_000
const recent = new Map<string, number>()

export function prefetchPath(href: string): void {
  let url: URL
  try {
    url = new URL(href, window.location.origin)
  } catch {
    return
  }
  if (url.origin !== window.location.origin) return
  const where = url.pathname + url.search
  const last = recent.get(where)
  if (last && Date.now() - last < RECENT_MS) return
  recent.set(where, Date.now())

  const path = url.pathname.replace(/\/$/, '') || '/'
  const parts = path.split('/').filter(Boolean)
  const [first, second] = parts

  if (path === '/dashboard') {
    pages.dashboard().catch(swallow)
    if (loggedIn) {
      prefetchLoad(CACHE.dashboard, [], getDashboard)
      prefetchLoad(CACHE.eventsWeek, [], () => getEvents({ when: 'week' }))
      prefetchLoad(CACHE.roadmap, [], getRoadmap)
      prefetchLoad(CACHE.matches, [], getMatches)
    }
  } else if (path === '/tracks') {
    pages.tracks().catch(swallow)
    prefetchLoad(CACHE.tracks, [], getTracks)
  } else if (first === 'tracks' && second) {
    pages.tracks().catch(swallow)
    prefetchLoad(CACHE.track, [second, loggedIn], () => getTrack(second))
  } else if (first === 'lessons' && second) {
    pages.lesson().catch(swallow)
    if (loggedIn) prefetchLoad(CACHE.lesson, [second], () => getLesson(second))
  } else if (path === '/opportunities') {
    pages.opportunities().catch(swallow)
    if (url.searchParams.get('tab') === 'events') {
      prefetchLoad(CACHE.events, ['', '', '', ''], () => getEvents({}))
      prefetchLoad(CACHE.communities, [], getCommunities)
    } else {
      prefetchLoad(CACHE.opportunities, ['', ''], () => getOpportunities({}))
    }
  } else if (first === 'opportunities' && second) {
    pages.opportunities().catch(swallow)
    prefetchLoad(CACHE.opportunity, [second], () => getOpportunity(second))
  } else if (path === '/roadmap') {
    pages.roadmap().catch(swallow)
    if (loggedIn) prefetchLoad(CACHE.roadmap, [], getRoadmap)
  } else if (first === 'projects' && second) {
    pages.project().catch(swallow)
    if (loggedIn) prefetchLoad(CACHE.project, [second], () => getProject(second))
  } else if (path === '/guide') {
    pages.guide().catch(swallow)
  } else if (path === '/profile') {
    pages.profile().catch(swallow)
  } else if (path === '/onboarding') {
    pages.onboarding().catch(swallow)
  } else if (path === '/admin') {
    pages.admin().catch(swallow)
  } else if (path === '/auth') {
    pages.auth().catch(swallow)
  }
}

function linkUnder(target: EventTarget | null): string | null {
  const element = target instanceof Element ? target.closest('a[href]') : null
  const href = element?.getAttribute('href')
  return href && !href.startsWith('#') ? href : null
}

// Call once at start-up. Finger down or mouse over or keyboard focus on a link = get ready for that page.
export function startPrefetching(): () => void {
  const handler = (event: Event) => {
    const href = linkUnder(event.target)
    if (href) prefetchPath(href)
  }
  const events = ['pointerover', 'touchstart', 'focusin'] as const
  events.forEach((name) => document.addEventListener(name, handler, { passive: true }))
  // When the phone is not busy, also download the code (not the data) of the pages people open most.
  const idle = (window as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1500))
  idle(() => {
    pages.tracks().catch(swallow)
    pages.opportunities().catch(swallow)
    if (loggedIn) pages.dashboard().catch(swallow)
  })
  return () => events.forEach((name) => document.removeEventListener(name, handler))
}
