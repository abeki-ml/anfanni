// The website's connection to Supabase, used ONLY for logging in and out.
// (All other data goes through our own backend; see AGENT_BRIEF.md Section 8.)
//
// The two values below are PUBLIC by design (the "publishable"/anon key). They are
// read from frontend/.env.local. The secret key lives only in backend/.env and
// must never be put here.

import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

// null = not set up. The login page then shows a clear message instead of crashing.
export const supabase = url && key ? createClient(url, key) : null

export const SUPABASE_NOT_SET_UP =
  'Login is not set up yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to frontend/.env.local, then restart the website.'
