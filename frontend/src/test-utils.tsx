// Helpers shared by the tests (not part of the real website).

import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import type { Session } from '@supabase/supabase-js'
import App from './App'
import type { Profile } from './lib/api'
import { AuthContext, type AuthState } from './lib/authContext'

export const learner: Profile = {
  id: '11111111-1111-1111-1111-111111111111',
  email: 'aisha@example.com',
  full_name: 'Aisha Bello',
  username: 'aisha-bello-3fa9',
  whatsapp_number: '+2348012345678',
  whatsapp_opt_in: true,
  event_alerts_opt_in: false,
  lga: 'Ilorin West',
  age_range: '18-24',
  education_level: 'ond',
  role: 'learner',
  created_at: '2026-12-18T10:00:00Z',
}

export const admin: Profile = { ...learner, id: '22222222-2222-2222-2222-222222222222', full_name: 'Faridat A.', role: 'admin' }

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

// A pretend "this person is logged in" state.
export function loggedInAs(profile: Profile): AuthState {
  const session = { access_token: 'test-token', user: { id: profile.id, email: profile.email, user_metadata: {} } } as unknown as Session
  return { ...loggedOut, session, profile, profileStatus: 'ready' }
}

// Opens the whole app at an address, logged out unless you say otherwise.
export function renderApp(path: string, auth: Partial<AuthState> = {}) {
  return render(
    <AuthContext.Provider value={{ ...loggedOut, ...auth }}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}
