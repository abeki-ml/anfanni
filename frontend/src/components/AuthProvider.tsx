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
import { Button, ErrorState, LoadingState } from './ui'

// The result of asking the backend "who am I?" for one particular user.
type Loaded = { userId: string; profile: Profile | null; status: 'ready' | 'missing' | 'error'; message?: string }

async function fetchProfile(userId: string): Promise<Loaded> {
  try {
    return { userId, profile: await getMe(), status: 'ready' }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && getDemoNote()) expireDemo() // the demo copy ended while the page was open
    // 404 = a normal situation: the account exists but the profile was never saved.
    if (error instanceof ApiError && error.status === 404) return { userId, profile: null, status: 'missing' }
    return { userId, profile: null, status: 'error', message: error instanceof Error ? error.message : 'Something went wrong.' }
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
  // Counts the profiles we saved ourselves (sign-up). An older "who am I?" answer that arrives AFTER that must not overwrite it:
  // right after sign-up the first answer is "404, no profile yet", and it used to land after the profile was saved.
  const savedProfiles = useRef(0)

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
        .then(() => {
          // Only while the copy is still the one in use: if the person logged in for real meanwhile, this late answer must not undo that.
          if (!active) return
          const stillDemo = demoSession()
          if (stillDemo) setSession(stillDemo)
          setLoading(false)
        })
        .catch((error) => {
          if (!active) return
          if (error instanceof ApiError && error.status === 401) expireDemo() // expired or deleted: the change handler below does the rest
          else {
            const stillDemo = demoSession() // the server may just be slow: keep the copy and let the pages show their own errors
            if (stillDemo) setSession(stillDemo)
          }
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
    let active = true
    // A demo visit does not download the login library just to look (the front desk only downloads it when a login is saved).
    // But we ALWAYS listen: when someone with a leftover demo copy logs in for real, that login must be heard.
    if (!getDemoNote()) {
      supabase.auth.getSession().then(({ data }) => {
        if (active && !getDemoNote()) {
          setSession(data.session)
          setLoading(false)
        }
      })
    }
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      if (!getDemoNote()) {
        setSession(next)
        setLoading(false)
      }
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
    const savedBefore = savedProfiles.current
    fetchProfile(userId).then((result) => {
      if (!cancelled && savedProfiles.current === savedBefore) setLoaded(result)
    })
    return () => {
      cancelled = true
    }
  }, [userId, reloadCount])

  const current = loaded && loaded.userId === userId ? loaded : null
  const profileStatus: ProfileStatus = !userId ? 'none' : current ? current.status : 'loading'

  const setProfile = useCallback((profile: Profile) => {
    savedProfiles.current += 1
    setLoaded({ userId: profile.id, profile, status: 'ready' })
  }, [])
  const reloadProfile = useCallback(() => {
    setLoaded(null)
    setReloadCount((count) => count + 1)
  }, [])
  const signOut = useCallback(async () => {
    const wasDemo = Boolean(getDemoNote())
    if (wasDemo) await finishDemo() // ends (deletes) the demo copy and forgets its secret
    else await supabase?.auth.signOut()
    forgetEverything()
    if (wasDemo) {
      // Ending a demo can take a while (the server may be waking up). If a REAL login happened meanwhile, that login must survive:
      // this used to wipe it, and the person was sent back to the login page right after logging in.
      setSession((current) => (current && !current.access_token.startsWith('demo.') ? current : null))
      setLoaded((current) => (current && current.profile?.is_demo ? null : current))
    } else {
      setLoaded(null)
      setSession(null)
    }
  }, [])

  const isDemo = Boolean(session?.access_token.startsWith('demo.'))
  const value = useMemo<AuthState>(
    () => ({ loading, session, profile: current?.profile ?? null, profileStatus, profileError: current?.message ?? null, setProfile, reloadProfile, signOut, isDemo, demoEnded }),
    [loading, session, current, profileStatus, setProfile, reloadProfile, signOut, isDemo, demoEnded],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// Wrap pages that need a login. Logged-out visitors are sent to the login page
// and brought back here afterwards. (The BACKEND also refuses them: this is only the friendly door.)
export function RequireAuth() {
  const { loading, session, demoEnded, profileStatus, profileError, reloadProfile, signOut } = useAuth()
  const location = useLocation()

  if (loading) return <LoadingState label="Checking your login…" />
  if (!session && demoEnded) return <Navigate to="/demo" replace /> // the demo copy expired: start a fresh one instead of asking for a login
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search)
    return <Navigate to={`/auth?next=${next}`} replace />
  }
  // Logged in, but the account could not be read from our server: SAY SO (never leave a page spinning or send the person back to the login page).
  if (profileStatus === 'error') {
    return (
      <div className="flex flex-col items-start gap-4">
        <ErrorState title="You are logged in, but we could not load your account" message={profileError ?? 'The server did not answer.'} onRetry={reloadProfile} />
        <Button variant="secondary" onClick={() => void signOut()}>Log out</Button>
      </div>
    )
  }
  // Logged in but the profile was never saved (for example the server was asleep during sign-up): finish it on the profile page.
  if (profileStatus === 'missing' && location.pathname !== '/profile') {
    return <Navigate to="/profile" replace state={{ notice: 'Your login works, but your details are not saved yet. Please finish them here.' }} />
  }
  return <Outlet />
}
