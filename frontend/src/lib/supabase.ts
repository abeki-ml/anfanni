// The website's connection to Supabase, used ONLY for logging in and out.
// (All other data goes through our own backend; see AGENT_BRIEF.md Section 8.)
//
// The two values below are PUBLIC by design (the "publishable"/anon key). They are
// read from frontend/.env.local. The secret key lives only in backend/.env and
// must never be put here.
//
// SPEED: the Supabase library is the biggest single download (about 57 KB squeezed). A visitor who has never logged in
// does not need it just to read the landing page, the tracks or the opportunities. So `supabase` below is a thin front
// desk with the same methods; the real library is downloaded the first time something needs it:
//   * a saved login exists on this phone, or the address contains a login link (an email confirmation), or
//   * the person opens the login page and presses Log in / Sign up, or
//   * a page asks for the session while a login is saved.
// A visitor with no saved login never downloads it unless they decide to log in.

import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

type Auth = SupabaseClient['auth']
type Listener = (event: AuthChangeEvent, session: Session | null) => void

// Supabase saves the login in the browser under this name (it is built from the project address).
function savedLoginName(address: string): string {
  return `sb-${new URL(address).hostname.split('.')[0]}-auth-token`
}

// Is there any sign that this person is, or is becoming, logged in?
export function looksLoggedIn(address: string): boolean {
  try {
    if (window.localStorage.getItem(savedLoginName(address)) !== null) return true
  } catch {
    return true // storage is blocked: ask the real library, which knows how to cope
  }
  const here = `${window.location.search}${window.location.hash}`
  return /access_token=|refresh_token=|[?&]code=|type=(recovery|signup|magiclink|invite)/.test(here)
}

function makeFrontDesk(address: string, anonKey: string) {
  let real: Promise<SupabaseClient> | null = null
  const listeners = new Set<Listener>()

  // Downloads the library once. Everything the real client announces is passed on to the pages that are listening.
  const load = () => {
    if (!real) {
      real = import('@supabase/supabase-js')
        .then(({ createClient }) => {
          const client = createClient(address, anonKey)
          client.auth.onAuthStateChange((event, session) => listeners.forEach((listener) => listener(event, session)))
          return client
        })
        .catch((error: unknown) => {
          // The download failed (offline, or the site was just updated and the old file is gone). Do not remember the failure for ever:
          // the next attempt downloads again. The caller shows the message.
          real = null
          throw new Error(`Failed to load the login service (${error instanceof Error ? error.message : 'network'}). Check your connection and reload the page.`)
        })
    }
    return real
  }

  const auth: Pick<Auth, 'getSession' | 'onAuthStateChange' | 'signInWithPassword' | 'signUp' | 'signOut'> = {
    async getSession() {
      if (!real && !looksLoggedIn(address)) return { data: { session: null }, error: null }
      return (await load()).auth.getSession()
    },
    onAuthStateChange(callback: Listener) {
      listeners.add(callback)
      if (looksLoggedIn(address)) void load() // a saved login: start the download now, the pages will hear the result
      return { data: { subscription: { id: 'front-desk', callback, unsubscribe: () => void listeners.delete(callback) } } }
    },
    async signInWithPassword(credentials) {
      return (await load()).auth.signInWithPassword(credentials)
    },
    async signUp(credentials) {
      return (await load()).auth.signUp(credentials)
    },
    async signOut(options) {
      if (!real && !looksLoggedIn(address)) return { error: null }
      return (await load()).auth.signOut(options)
    },
  }
  // Only for a learner's own project screenshots (images, up to 2 MB). The rules about who may write where are in the database (see README).
  const storage = {
    from: (bucket: string) => ({
      async upload(path: string, file: File, options: { contentType: string; upsert: boolean }) {
        return (await load()).storage.from(bucket).upload(path, file, options)
      },
    }),
  }
  return { auth, storage }
}

// null = not set up. The login page then shows a clear message instead of crashing.
export const supabase = url && key ? makeFrontDesk(url, key) : null

export const SUPABASE_NOT_SET_UP =
  'Login is not set up yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to frontend/.env.local, then restart the website.'
