// Demo mode (Phase 16): a visitor tries the app as "Aisha (Demo)" with no sign-up.
//
// The browser keeps ONE small note in localStorage: the demo copy's secret ("demo.…") and its end time. api.ts shows that secret to the
// backend instead of a Supabase login. Opening the site again in the same browser finds the note and continues the same copy;
// "Restart demo" swaps it for a brand-new copy. If storage is blocked, the demo simply lasts until the page is closed.

import { ApiError, endDemoSession, startDemo } from './api'
import { forgetEverything } from './useLoad'

const KEY = 'anfanni-demo'

export type DemoNote = { token: string; userId: string; expiresAt: string }

let memory: DemoNote | null = null // used when localStorage is blocked
const listeners = new Set<() => void>()

function read(): DemoNote | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null // storage works and holds nothing: there is no demo (the browser's data may have been cleared)
    const note = JSON.parse(raw) as DemoNote
    return typeof note.token === 'string' && note.token.startsWith('demo.') && typeof note.userId === 'string' ? note : null
  } catch {
    return memory // storage is blocked (or the note is damaged): use the copy kept for this page visit
  }
}

// How many times "Restart demo" was pressed in this visit. The page area is rebuilt each time (see Layout.tsx), so it never keeps showing the
// numbers of the copy that was just deleted. (It must NOT be rebuilt for anything else: a half-typed login form would be wiped.)
let restarts = 0
export const getDemoRestarts = () => restarts

export const getDemoNote = (): DemoNote | null => read()
export const getDemoToken = (): string | null => read()?.token ?? null

function write(note: DemoNote | null) {
  memory = note
  try {
    if (note) window.localStorage.setItem(KEY, JSON.stringify(note))
    else window.localStorage.removeItem(KEY)
  } catch {
    // blocked storage: the in-memory copy still works for this page visit
  }
  listeners.forEach((listener) => listener())
}

// The login screen listens, so it notices a new, restarted or ended demo copy at once.
export function onDemoChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const forgetDemoNote = () => write(null)

// The backend said the copy is gone (24 hours passed, or it was deleted). Forget it AND remember why, so the pages can start a fresh one.
let expired = false
export function expireDemo() {
  expired = true
  write(null)
}
export function wasDemoExpired(): boolean {
  const was = expired
  expired = false
  return was
}

// Makes a new demo copy (and removes the old one when `restart` is true), and remembers its secret.
export async function beginDemo(restart = false): Promise<DemoNote> {
  const old = restart ? getDemoToken() : null
  const started = await startDemo(old)
  forgetEverything() // nothing remembered for the old copy may be shown for the new one
  const note = { token: started.token, userId: started.user_id, expiresAt: started.expires_at }
  if (restart) restarts += 1
  write(note)
  return note
}

// Ends the copy now (log out, or "create my own account"). Never fails loudly: the copy is deleted after 24 hours anyway.
export async function finishDemo(): Promise<void> {
  try {
    await endDemoSession()
  } catch (error) {
    if (!(error instanceof ApiError)) return
  }
  forgetEverything()
  write(null)
}

// A real login or sign-up starts while this browser still holds a demo copy: the demo must end FIRST, or the app keeps showing "Aisha (Demo)"
// and ignores the real login. The copy is removed from the server in the background (it would be deleted after 24 hours anyway).
export function leaveDemoForRealLogin(): void {
  if (!getDemoNote()) return
  void endDemoSession().catch(() => undefined) // reads the demo secret now, before the note is forgotten below
  write(null)
}

// True from the moment a sign-up starts until its profile is saved. The sign-up page watches it: the page can be rebuilt while it works
// (for example when a leftover demo copy ends), and a rebuilt page must not rush on to the dashboard before the profile exists.
export const signupFlow = { inFlight: false }
