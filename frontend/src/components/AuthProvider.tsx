// Keeps track of who is logged in and loads their profile, then shares that with every page
// (through lib/authContext.ts). Also holds RequireAuth: the "members only" door for pages.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import type { Session } from '@supabase/supabase-js'
import { ApiError, getDemoSession, getMe, type Profile } from '../lib/api'
import { expireDemo, finishDemo, getDemoNote, onDemoChange, wasDemoExpired } from '../lib/demo'
import { AuthContext, useAuth, type AuthState, type ProfileStatus } from '../lib/authContext'
import { setLoggedIn } from '../lib/prefetch'
import { supabase } from '../lib/supabase'
import { forgetEverything } from '../lib/useLoad'
import { LoadingState } from './ui'

// The result of asking the backend "who am I?" for one particular user.
type Loaded = { userId: string; profile: Profile | null; status: 'ready' | 'missing' | 'error' }

async function fetchProfile(userId: string): Promise<Loaded> {
  try {
    return { userId, profile: await getMe(), status: 'ready' }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && getDemoNote()) expireDemo() // the demo copy ended while the page was open
    // 404 = a normal situation: the account exists but the profile was never saved.
    return { userId, profile: null, status: error instanceof ApiError && error.status === 404 ? 'missing' : 'error' }
  }
}

// A demo visitor has no Supabase login. We build a small stand-in "session" from the note in the browser (lib/demo.ts).
function demoSession(): Session | null {
  const note = getDemoNote()
  return note ? ({ access_token: note.token, user: { id: note.userId, email: '', user_metadata: {} } } as unknown as Session) : null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(supabase !== null || getDemoNote() !== null) // nothing to wait for if login is not set up
  const [demoEnded, setDemoEnded] = useState(false)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [reloadCount, setReloadCount] = useState(0)
  const lastUser = useRef<string | null>(null)

  // 1a. A demo copy from an earlier visit? Ask the backend whether it is still alive. If not, forget it (and remember that it ended).
  // The demo note changes when a copy is started, restarted or ended: follow it.
  useEffect(() => {
    let active = true
    const check = () => {
      const note = getDemoNote()
      if (!note) {
        setSession((current) => (current && current.access_token.startsWith('demo.') ? null : current))
        return
      }
      setSession(demoSession())
    }
    const note = getDemoNote()
    if (note) {
      getDemoSession()
        .then(() => active && (setSession(demoSession()), setLoading(false)))
        .catch((error) => {
          if (!active) return
          if (error instanceof ApiError && error.status === 401) expireDemo() // expired or deleted: the change handler below does the rest
          else setSession(demoSession()) // the server may just be slow: keep the copy and let the pages show their own errors
          setLoading(false)
        })
    }
    const stop = onDemoChange(() => {
      setDemoEnded(wasDemoExpired())
      check()
    })
    return () => {
      active = false
      stop()
    }
  }, [])

  // 1b. Is someone already logged in (from an earlier visit)? And tell me whenever that changes.
  useEffect(() => {
    if (!supabase) return
    if (getDemoNote()) return // a demo visit: the Supabase library is not even downloaded
    let active = true
    supabase.auth.getSession().then(({ data }) => {
      if (active && !getDemoNote()) {
        setSession(data.session)
        setLoading(false)
      }
    })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!getDemoNote()) setSession(next)
    })
    return () => {
      active = false
      data.subscription.unsubscribe()
    }
  }, [])

  // 2. When a person is logged in, fetch their profile from our backend.
  const userId = session?.user.id ?? null
  useEffect(() => {
    // Logged out, or a different person: nothing remembered for the last person may be shown to this one.
    // (Opening the site and finding yourself already logged in is not a change of person, so the public pages stay remembered.)
    if (lastUser.current && lastUser.current !== userId) forgetEverything()
    lastUser.current = userId
    setLoggedIn(userId !== null)
    if (!userId) return
    let cancelled = false
    fetchProfile(userId).then((result) => {
      if (!cancelled) setLoaded(result)
    })
    return () => {
      cancelled = true
    }
  }, [userId, reloadCount])

  const current = loaded && loaded.userId === userId ? loaded : null
  const profileStatus: ProfileStatus = !userId ? 'none' : current ? current.status : 'loading'

  const setProfile = useCallback((profile: Profile) => setLoaded({ userId: profile.id, profile, status: 'ready' }), [])
  const reloadProfile = useCallback(() => {
    setLoaded(null)
    setReloadCount((count) => count + 1)
  }, [])
  const signOut = useCallback(async () => {
    if (getDemoNote()) await finishDemo() // ends (deletes) the demo copy and forgets its secret
    else await supabase?.auth.signOut()
    forgetEverything()
    setLoaded(null)
    setSession(null)
  }, [])

  const isDemo = Boolean(session?.access_token.startsWith('demo.'))
  const value = useMemo<AuthState>(
    () => ({ loading, session, profile: current?.profile ?? null, profileStatus, setProfile, reloadProfile, signOut, isDemo, demoEnded }),
    [loading, session, current, profileStatus, setProfile, reloadProfile, signOut, isDemo, demoEnded],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// Wrap pages that need a login. Logged-out visitors are sent to the login page
// and brought back here afterwards. (The BACKEND also refuses them: this is only the friendly door.)
export function RequireAuth() {
  const { loading, session, demoEnded } = useAuth()
  const location = useLocation()

  if (loading) return <LoadingState label="Checking your login…" />
  if (!session && demoEnded) return <Navigate to="/demo" replace /> // the demo copy expired: start a fresh one instead of asking for a login
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/auth?next=${next}`} replace />
  }
  return <Outlet />
}
