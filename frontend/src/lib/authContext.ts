// What every page can ask about the person using the site: "Am I logged in? Who am I?"
// The matching provider (the thing that fills this in) is components/AuthProvider.tsx.

import { createContext, useContext } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { Profile } from './api'

// loading = we have not heard back yet; ready = profile loaded; missing = logged in but never saved a profile;
// error = could not load it; none = logged out.
export type ProfileStatus = 'none' | 'loading' | 'ready' | 'missing' | 'error'

export type AuthState = {
  loading: boolean // true while we check whether someone was already logged in
  session: Session | null
  profile: Profile | null
  profileStatus: ProfileStatus
  profileError?: string | null // why the profile could not be loaded (only when profileStatus is 'error')
  setProfile: (profile: Profile) => void // used right after saving, so pages update at once
  reloadProfile: () => void
  signOut: () => Promise<void>
  isDemo: boolean // this is a throwaway demo copy ("Aisha (Demo)"), not a real account
  demoEnded: boolean // the demo copy this browser had has expired or was deleted
}

const loggedOut: AuthState = {
  loading: false,
  session: null,
  profile: null,
  profileStatus: 'none',
  setProfile: () => undefined,
  reloadProfile: () => undefined,
  signOut: async () => undefined,
  isDemo: false,
  demoEnded: false,
}

export const AuthContext = createContext<AuthState>(loggedOut)

export function useAuth(): AuthState {
  return useContext(AuthContext)
}
