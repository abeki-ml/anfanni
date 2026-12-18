// All calls from the website to our backend live in this one file.
// (Later phases add more functions here, e.g. getTracks(), getOpportunities().)

import { supabase } from './supabase'

// Where the backend lives. In development it is the FastAPI server on your laptop.
// To point at a different server later, set VITE_API_URL in frontend/.env.local.
const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/$/, '')

// Give up after 8 seconds so the page never "loads" forever on a weak connection.
const TIMEOUT_MS = 8000

// A small error type so the screen can show a friendly message.
export class ApiError extends Error {
  status: number | null // the HTTP code (404, 403, ...) or null when we never got an answer

  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

/* ---------- Types: the shapes the backend sends and receives ---------- */

export type HealthResponse = { status: string }

export type Profile = {
  id: string
  email: string
  full_name: string
  username: string
  whatsapp_number: string | null
  whatsapp_opt_in: boolean
  event_alerts_opt_in: boolean
  lga: string | null
  age_range: string | null
  education_level: string | null
  role: 'learner' | 'admin'
  created_at: string
}

export type ProfileInput = {
  full_name: string
  whatsapp_number: string | null
  whatsapp_opt_in: boolean
  event_alerts_opt_in: boolean
  lga: string | null
  age_range: string
  education_level: string
  privacy_consent: boolean
}

/* ---------- The one function that talks to the server ---------- */

// The backend explains problems in "detail": a sentence, or a list for form mistakes.
export function messageFromDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as { msg?: unknown }
    if (typeof first?.msg === 'string') return first.msg.replace(/^Value error, /, '')
  }
  return null
}

async function accessToken(): Promise<string | null> {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession() // refreshes an old token automatically
  return data.session?.access_token ?? null
}

async function request<T>(path: string, options: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.auth) {
    const token = await accessToken()
    if (!token) throw new ApiError('Please log in to continue.', 401)
    headers.Authorization = `Bearer ${token}`
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    const response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
    if (!response.ok) {
      let detail: string | null = null
      try {
        detail = messageFromDetail((await response.json()).detail)
      } catch {
        // The answer was not JSON; use the generic message below.
      }
      throw new ApiError(detail ?? `The server answered with an error (code ${response.status}).`, response.status)
    }
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The server took too long to answer.')
    }
    throw new ApiError('Could not reach the server. Is the backend running?')
  } finally {
    clearTimeout(timer)
  }
}

/* ---------- The calls the pages use ---------- */

// Asks the backend "are you awake?" (GET /api/health).
export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health')
}

// My own profile. Throws ApiError with status 404 if I signed up but never saved one.
export function getMe(): Promise<Profile> {
  return request<Profile>('/api/me', { auth: true })
}

// Creates or updates my profile, including the WhatsApp opt-in boxes.
export function saveMe(data: ProfileInput): Promise<Profile> {
  return request<Profile>('/api/me', { method: 'PUT', body: data, auth: true })
}

// Is the logged-in person an admin? The SERVER decides: 403 means no.
export async function checkAdmin(): Promise<boolean> {
  try {
    await request<{ ok: boolean }>('/api/admin/check', { auth: true })
    return true
  } catch (error) {
    if (error instanceof ApiError && (error.status === 403 || error.status === 401)) return false
    throw error
  }
}
