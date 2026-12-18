// The login library is downloaded only when it is needed (see supabase.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const created = vi.fn()
const realAuth = {
  getSession: vi.fn(async () => ({ data: { session: { access_token: 'real-token' } }, error: null })),
  signInWithPassword: vi.fn(async () => ({ data: {}, error: null })),
  signUp: vi.fn(async () => ({ data: {}, error: null })),
  signOut: vi.fn(async () => ({ error: null })),
  onAuthStateChange: vi.fn((callback: (event: string, session: unknown) => void) => {
    realAuth.announce = callback
    return { data: { subscription: { unsubscribe: vi.fn() } } }
  }),
  announce: (() => undefined) as (event: string, session: unknown) => void,
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => {
    created(...args)
    return { auth: realAuth }
  },
}))

const SAVED = 'sb-demo-auth-token' // what Supabase calls the saved login for https://demo.supabase.co

async function frontDesk() {
  vi.resetModules()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://demo.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'public-key')
  const module = await import('./supabase')
  return module.supabase!
}

beforeEach(() => {
  created.mockClear()
  Object.values(realAuth).forEach((fn) => typeof fn === 'function' && 'mockClear' in fn && (fn as { mockClear: () => void }).mockClear())
  localStorage.clear()
  window.history.replaceState({}, '', '/')
})
afterEach(() => vi.unstubAllEnvs())

describe('the login library is loaded on demand', () => {
  it('a visitor with no saved login learns "nobody is logged in" without downloading the library', async () => {
    const supabase = await frontDesk()
    expect(await supabase.auth.getSession()).toEqual({ data: { session: null }, error: null })
    expect(created).not.toHaveBeenCalled()
  })

  it('signing out when nobody is logged in does not download it either', async () => {
    const supabase = await frontDesk()
    expect(await supabase.auth.signOut()).toEqual({ error: null })
    expect(created).not.toHaveBeenCalled()
  })

  it('a saved login loads it and gives back the real session', async () => {
    localStorage.setItem(SAVED, '{"access_token":"x"}')
    const supabase = await frontDesk()
    expect((await supabase.auth.getSession()).data.session).toEqual({ access_token: 'real-token' })
    expect(created).toHaveBeenCalledTimes(1)
    expect(created).toHaveBeenCalledWith('https://demo.supabase.co', 'public-key')
  })

  it('a login link in the address (an email confirmation) loads it', async () => {
    window.history.replaceState({}, '', '/auth#access_token=abc&type=signup')
    const supabase = await frontDesk()
    await supabase.auth.getSession()
    expect(created).toHaveBeenCalledTimes(1)
  })

  it('pressing Log in or Sign up loads it once and passes the details on', async () => {
    const supabase = await frontDesk()
    await supabase.auth.signInWithPassword({ email: 'a@b.com', password: 'secret123' })
    await supabase.auth.signUp({ email: 'a@b.com', password: 'secret123' })
    expect(created).toHaveBeenCalledTimes(1) // not once per call
    expect(realAuth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@b.com', password: 'secret123' })
    expect(realAuth.signUp).toHaveBeenCalledTimes(1)
  })

  it('pages that were already listening hear the login when it happens, and can stop listening', async () => {
    const supabase = await frontDesk()
    const heard = vi.fn()
    const { data } = supabase.auth.onAuthStateChange(heard)
    expect(created).not.toHaveBeenCalled() // nobody saved: nothing to wait for yet
    await supabase.auth.signInWithPassword({ email: 'a@b.com', password: 'secret123' }) // this loads the library
    realAuth.announce('SIGNED_IN', { user: { id: 'u1' } })
    expect(heard).toHaveBeenCalledWith('SIGNED_IN', { user: { id: 'u1' } })
    data.subscription.unsubscribe()
    realAuth.announce('SIGNED_OUT', null)
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('with a saved login, listening starts the download straight away', async () => {
    localStorage.setItem(SAVED, '{"access_token":"x"}')
    const supabase = await frontDesk()
    supabase.auth.onAuthStateChange(() => undefined)
    await vi.waitFor(() => expect(created).toHaveBeenCalledTimes(1))
  })

  it('is null when login is not set up, so the pages can say so', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_SUPABASE_URL', '')
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
    expect((await import('./supabase')).supabase).toBeNull()
  })
})
