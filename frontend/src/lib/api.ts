// All calls from the website to our backend live in this one file.
// (Later phases add more functions here, e.g. getTracks(), getOpportunities().)

import { supabase } from './supabase'
import { apiBase, apiFetch, configureApiBase, isSameSite, sameSiteApi, type ApiEnv } from './apiBase'
import { getDemoToken } from './demo'
import { forgetEverything } from './useLoad'

// Where the backend lives. In development it is the FastAPI server on your laptop.
// To point at a different server, set VITE_API_URL in frontend/.env.local (on Vercel: Project Settings, Environment Variables).
// The value is baked into the website when it is BUILT, so after changing it on Vercel you must redeploy.
export function resolveApiUrl(env: ApiEnv): { url: string; missing: boolean } {
  const given = (env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
  if (given) return { url: given, missing: false }
  // A production website that falls back to "localhost" would silently talk to nothing: refuse and say why instead.
  return { url: 'http://localhost:8000', missing: Boolean(env.PROD) }
}
const API = resolveApiUrl(import.meta.env)
// In production the website asks its OWN address and Vercel forwards to the backend (see lib/apiBase.ts), so VITE_API_URL is only the fallback
// and a build without it still works.
const SAME_SITE = sameSiteApi(import.meta.env, typeof window === 'undefined' ? 'localhost' : window.location.hostname)
configureApiBase(SAME_SITE, API.missing ? '' : API.url)
const API_MISSING = API.missing && !SAME_SITE
const API_MISSING_MESSAGE = 'This website was built without its server address (VITE_API_URL). Tell the site owner.'

// Give up after 8 seconds so the page never "loads" forever on a weak connection.
// (AI answers can take longer, so those calls pass AI_TIMEOUT_MS.)
const TIMEOUT_MS = 8000
export const AI_TIMEOUT_MS = 45000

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
  is_demo?: boolean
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

function hostOf(address: string): string {
  try {
    return new URL(address).host
  } catch {
    return address
  }
}

async function accessToken(): Promise<string | null> {
  const demo = getDemoToken() // a demo visitor shows the demo secret instead of a Supabase login (lib/demo.ts)
  if (demo) return demo
  if (!supabase) return null
  const { data } = await supabase.auth.getSession() // refreshes an old token automatically
  return data.session?.access_token ?? null
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean | 'optional'; timeoutMs?: number } = {},
): Promise<T> {
  if (API_MISSING) throw new ApiError(API_MISSING_MESSAGE)
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.auth) {
    const token = await accessToken()
    // auth: true = must be logged in. auth: 'optional' = send the login if there is one (public pages).
    if (!token && options.auth === true) throw new ApiError('Please log in to continue.', 401)
    if (token) headers.Authorization = `Bearer ${token}`
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS)

  try {
    const response = await apiFetch(path, {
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
    // Something was saved: whatever pages remembered may now be out of date, so forget it all (see useLoad.ts).
    // (The AI chat does not come through here: it has its own streaming call below, and changes nothing a page remembers.)
    if (options.method && options.method !== 'GET') forgetEverything()
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The server took too long to answer. It may be waking up: wait a few seconds and try again.')
    }
    // The address is not a secret (it is in every request the browser makes); naming it makes "wrong address" and "blocked by CORS" easy to spot.
    const where = isSameSite() ? window.location.host : hostOf(apiBase())
    throw new ApiError(`Could not reach the server (${where}). It may be offline, or it does not allow this website's address (${window.location.origin}).`)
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
// A cold backend (the free Render plan sleeps) needs about 30 seconds to wake up, so these two calls wait longer than the usual 8 seconds:
// giving up early is what made a first login look like it had failed.
const WAKE_UP_MS = 45000

export function getMe(): Promise<Profile> {
  return request<Profile>('/api/me', { auth: true, timeoutMs: WAKE_UP_MS })
}

// Creates or updates my profile, including the WhatsApp opt-in boxes.
export function saveMe(data: ProfileInput): Promise<Profile> {
  return request<Profile>('/api/me', { method: 'PUT', body: data, auth: true, timeoutMs: WAKE_UP_MS })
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

/* ---------- Learning (Phase 3) ---------- */

export type TrackSummary = {
  slug: string
  title: string
  level?: string | null // Beginner / Intermediate / Advanced
  summary: string | null
  device_needed: string | null
  skills_taught: string[]
  module_count: number
  lesson_count: number
}

export type LessonRef = { id: string; order: number; title: string; est_minutes: number | null; has_video: boolean; completed: boolean }
export type ModuleOut = { id: string; order: number; title: string; summary: string | null; skills: string[]; lessons: LessonRef[] }

export type TrackDetail = {
  slug: string
  title: string
  level?: string | null
  summary: string | null
  who_its_for: string | null
  device_needed: string | null
  skills_taught: string[]
  tools: { label: string; items: string[] }[]
  modules: ModuleOut[]
  projects: { id: string; title: string }[]
  lesson_count: number
  completed_count: number
  next_lesson_id: string | null
}

export type LessonOut = {
  id: string
  title: string
  track: { slug: string; title: string }
  module: { order: number; title: string }
  order: number
  notes_md: string
  practice_task_md: string | null
  est_minutes: number | null
  video: { youtube_id: string; title: string | null; creator: string | null; url: string | null; minutes: number | null } | null
  resource: { title: string | null; creator: string | null; url: string | null } | null
  quiz: { id: string; question: string; options: string[] }[]
  pass_mark: number
  progress: { completed: boolean; best_score: number | null }
  previous_lesson_id: string | null
  next_lesson_id: string | null
}

export type QuizResult = {
  score: number
  passed: boolean
  pass_mark: number
  best_score: number
  completed: boolean
  results: { question_id: string; chosen_index: number; correct: boolean; correct_index: number; explanation: string | null }[]
}

export type DashboardOut = {
  active_track_slug?: string | null
  recommended_track_title?: string | null
  full_name: string
  recommended_track_slug: string | null
  needs_onboarding: boolean
  tracks: { slug: string; title: string; lesson_count: number; completed_count: number; recommended: boolean }[]
  completed_lessons: number
  next_lesson: { id: string; title: string; track_title: string; module_title: string } | null
}

export const getTracks = () => request<TrackSummary[]>('/api/tracks')
// Logged-in people also get their finished lessons marked; visitors get the plain track.
export const getTrack = (slug: string) => request<TrackDetail>(`/api/tracks/${encodeURIComponent(slug)}`, { auth: 'optional' })
export const getLesson = (id: string) => request<LessonOut>(`/api/lessons/${id}`, { auth: true })
export const submitQuiz = (id: string, answers: number[]) =>
  request<QuizResult>(`/api/lessons/${id}/quiz`, { method: 'POST', body: { answers }, auth: true })
export const getDashboard = () => request<DashboardOut>('/api/dashboard', { auth: true })

/* ---------- The AI mentor (Career Guide and lesson tutor are one AI with tools) ---------- */

export type ChatMessage = { role: 'user' | 'assistant'; content: string }
// One tool the AI used while answering, e.g. "Searched verified opportunities", count 3.
export type ToolUse = { name: string; label: string; count: number | null }
export type ChatReply = { reply: string; sources: { lesson_id: string; title: string }[]; tools?: ToolUse[] }
// What the server tells us while the AI works (one JSON line per event).
export type ChatEvent =
  | { type: 'tool'; name: string; label: string; state: 'running' | 'done'; count?: number | null }
  | ({ type: 'reply' } & ChatReply)
  | { type: 'error'; status: number; message: string }

export const getChat = (context: string) => request<ChatMessage[]>(`/api/chat?context=${encodeURIComponent(context)}`, { auth: true })

// A tool call can need several AI steps one after another, so the whole turn gets longer than a normal call.
const STREAM_TIMEOUT_MS = 90000

// Sends a question and reports each event as it arrives, so the screen can show "Searching verified opportunities…".
// Resolves with the final answer. Throws ApiError if the AI could not answer.
async function streamChat(path: string, body: unknown, onEvent: (event: ChatEvent) => void): Promise<ChatReply> {
  if (API_MISSING) throw new ApiError(API_MISSING_MESSAGE)
  const token = await accessToken()
  if (!token) throw new ApiError('Please log in to continue.', 401)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), STREAM_TIMEOUT_MS)
  const result: { answer: ChatReply | null } = { answer: null } // an object, so TypeScript sees changes made inside handle()

  const handle = (line: string) => {
    if (!line.trim()) return
    let event: ChatEvent
    try {
      event = JSON.parse(line) as ChatEvent
    } catch {
      return // ignore a broken line instead of failing the whole answer
    }
    if (event.type === 'error') throw new ApiError(event.message, event.status)
    if (event.type === 'reply') result.answer = event
    onEvent(event)
  }

  try {
    const response = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) {
      let detail: string | null = null
      try {
        detail = messageFromDetail((await response.json()).detail)
      } catch {
        // not JSON: use the generic message below
      }
      throw new ApiError(detail ?? `The server answered with an error (code ${response.status}).`, response.status)
    }
    const reader = response.body?.getReader()
    if (!reader) {
      for (const line of (await response.text()).split('\n')) handle(line)
    } else {
      const decoder = new TextDecoder()
      let pending = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        pending += decoder.decode(value, { stream: true })
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        lines.forEach(handle)
      }
      handle(pending)
    }
    if (!result.answer) throw new ApiError('The AI did not finish answering. Please try again.')
    return result.answer
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') throw new ApiError('The AI took too long to answer. Please try again.')
    throw new ApiError('Could not reach the server. Is the backend running?')
  } finally {
    clearTimeout(timer)
  }
}

export const streamGuide = (message: string, onEvent: (event: ChatEvent) => void) => streamChat('/api/guide/chat/stream', { message }, onEvent)
export const streamTutor = (lessonId: string, message: string, onEvent: (event: ChatEvent) => void) =>
  streamChat('/api/tutor/stream', { lesson_id: lessonId, message }, onEvent)

/* ---------- AI roadmap ---------- */

export type RoadmapStep = { id: string; text: string; done: boolean }
export type RoadmapLesson = { id: string; lesson_id: string; title: string; done: boolean; completed: boolean }
export type RoadmapStage = {
  id: string
  title: string
  start_week: number
  end_week: number
  focus: string
  topics: RoadmapStep[]
  lessons: RoadmapLesson[]
  practice: RoadmapStep[]
}
export type Roadmap = {
  title: string
  summary: string
  total_weeks: number
  goal: string
  hours_per_week: number
  device_access: string
  skills: string[]
  stages: RoadmapStage[]
  project: { id: string; title: string; description: string; deliverables: string[]; done: boolean }
  progress: { done: number; total: number }
}
export type RoadmapState = {
  roadmap: Roadmap | null
  defaults: { skills: string[]; hours_per_week: number; device_access: string }
  ai_available: boolean
}
export type RoadmapInput = { goal: string; skills: string[]; hours_per_week: number; device_access: string }

const ROADMAP_TIMEOUT_MS = 90000
export const getRoadmap = () => request<RoadmapState>('/api/roadmap', { auth: true })
export const createRoadmap = (input: RoadmapInput) =>
  request<{ roadmap: Roadmap }>('/api/roadmap', { method: 'POST', body: input, auth: true, timeoutMs: ROADMAP_TIMEOUT_MS })
export const adjustRoadmap = (requestText: string) =>
  request<{ roadmap: Roadmap }>('/api/roadmap/adjust', { method: 'POST', body: { request: requestText }, auth: true, timeoutMs: ROADMAP_TIMEOUT_MS })
export const tickRoadmapStep = (stepId: string, done: boolean) =>
  request<{ roadmap: Roadmap }>(`/api/roadmap/steps/${encodeURIComponent(stepId)}`, { method: 'PATCH', body: { done }, auth: true })

/* ---------- Onboarding and mentors (Phase 5) ---------- */

export type OnboardingInput = {
  skills: { name: string; level: 'beginner' | 'intermediate' | 'advanced' }[]
  goals: string[]
  interests: string[]
  device_access: string
  free_text: string | null
  chosen_track?: string
}

export type TrackScore = { slug: string; title: string; score: number; reasons: string[] }

export type OnboardingResult = {
  needs_choice: boolean
  tied: TrackScore[]
  recommended: { slug: string; title: string } | null
  breakdown: TrackScore[]
  explanation: string | null
  start_lesson: { id: string; title: string } | null
  skills_saved: { name: string; level: string }[]
  ai_used: boolean
}

export type OnboardingSaved = {
  skills: { name: string; level: string }[]
  goals: string[]
  interests: string[]
  device_access: string | null
  free_text: string | null
  recommended: { slug: string; title: string } | null
  ai_available: boolean
}

export type Mentor = { id: string; name: string; title: string | null; areas: string[]; available_hours: string | null }

export const getOnboarding = () => request<OnboardingSaved>('/api/onboarding', { auth: true })
export const postOnboarding = (data: OnboardingInput) =>
  request<OnboardingResult>('/api/onboarding', { method: 'POST', body: data, auth: true, timeoutMs: AI_TIMEOUT_MS })
export const getMentors = () => request<Mentor[]>('/api/mentors', { auth: true })
export const requestMentor = (mentor_id: string, topic: string | null) =>
  request<{ mentor: { name: string }; message: string; link: string }>('/api/mentor-requests', {
    method: 'POST',
    body: { mentor_id, topic },
    auth: true,
    timeoutMs: AI_TIMEOUT_MS,
  })

/* ---------- Projects and portfolio (Phase 6) ---------- */

export type RubricLine = { criterion: string; max_points: number; description: string }
export type Review = {
  criteria: { criterion: string; score: number; max: number; justification: string; tip: string }[]
  total: number
  out_of: number
  percent: number
  summary: string
  top_strength: string
  top_fix: string
  note: string
}
export type SubmissionOut = {
  id: string
  project_id: string
  project_title: string | null
  repo_url: string | null
  writeup: string | null
  status: 'submitted' | 'passed' | 'needs_work'
  score: number | null
  ai_score: number | null
  overridden: boolean
  review: Review | null
  pass_mark: number
  review_label: string
  created_at: string | null
}
export type ProjectOut = {
  id: string
  title: string
  brief_md: string | null
  rubric: RubricLine[]
  skills_verified: string[]
  track: { slug: string; title: string }
  pass_mark: number
  submissions: SubmissionOut[]
}
export type PortfolioOut = {
  name: string
  username: string
  bio: string | null
  track: string | null
  skills: { name: string; level: string; evidence: { project: string | null; score: number | null; link: string | null } | null }[]
  projects: { project: string; score: number; link: string | null; summary: string | null; label: string }[]
  lessons_completed: number
  is_public: boolean
  is_owner: boolean
}
export type MyPortfolio = { username: string; bio: string; portfolio_public: boolean; verified_skills: PortfolioOut['skills'] }

export const getProject = (id: string) => request<ProjectOut>(`/api/projects/${id}`, { auth: true })
export const getProjectGuide = (id: string) =>
  request<{ guide_md: string }>(`/api/projects/${id}/guide`, { method: 'POST', auth: true, timeoutMs: AI_TIMEOUT_MS })
export const submitProject = (id: string, data: { repo_url: string | null; writeup: string }) =>
  request<SubmissionOut>(`/api/projects/${id}/submissions`, { method: 'POST', body: data, auth: true, timeoutMs: AI_TIMEOUT_MS })
export const getPortfolio = (username: string) => request<PublicPortfolio>(`/api/portfolio/${encodeURIComponent(username)}`, { auth: 'optional' })
export const getMyPortfolio = () => request<MyPortfolio>('/api/me/portfolio', { auth: true })
export const saveMyPortfolio = (data: { bio: string | null; portfolio_public: boolean }) =>
  request<{ username: string; bio: string; portfolio_public: boolean }>('/api/me/portfolio', { method: 'PUT', body: data, auth: true })
export const draftBio = () => request<{ bio: string }>('/api/me/portfolio/bio-draft', { method: 'POST', auth: true, timeoutMs: AI_TIMEOUT_MS })

/* ---------- Opportunities and events (Phase 7) ---------- */

export type OpportunityType = 'grant' | 'government_programme' | 'internship' | 'fellowship' | 'training' | 'job' | 'competition' | 'event'
export type OpportunityStatus = 'open' | 'upcoming' | 'happening_now' | 'watch' | 'closed' | 'past'

export type OpportunityCard = {
  id: string
  title: string
  organisation: string | null
  type: OpportunityType
  event_type: string | null
  status: OpportunityStatus
  location_scope: 'kwara' | 'nigeria' | 'remote_global' | null
  deadline: string | null // YYYY-MM-DD
  deadline_note: string | null
  closing_soon: boolean
  event_start: string | null
  event_end: string | null
  time_known: boolean
  venue: string | null
  city: string | null
  mode: 'in_person' | 'online' | 'hybrid' | null
  cost: 'free' | 'paid' | 'unknown' | null
  price_note: string | null
  recurrence_note: string | null
  topics: string[]
  source_url: string | null
  source_type: 'official' | 'news' | 'aggregator' | null
  last_checked_at: string | null
  verified: boolean // true only if an admin really checked it
  description: string | null
  source_name: string | null // who the information comes from
  official_url: string | null // where to apply or register
  official_label: string // "Apply on official site" or "Register"
  image_thumb_url: string | null // the official flyer, about 400 px wide
  image_url: string | null // the official flyer, about 1200 px wide
  image_credit: string | null // shown as "Image: <credit>"
  image_via?: string | null // where the picture came from, e.g. "organiser homepage: brand image"
  image_page_url?: string | null // the page the picture was taken from
}

export type OpportunityFull = OpportunityCard & {
  eligibility_text: string | null
  benefits: string | null
  application_url: string | null
  registration_url: string | null
  organiser_community: string | null
}

export type EventsOut = { dated: OpportunityCard[]; watch: OpportunityCard[] }
export type Community = { name: string; focus: string; url: string }

function query(params: Record<string, string | undefined>): string {
  const pairs = Object.entries(params).filter(([, v]) => v)
  return pairs.length ? `?${new URLSearchParams(pairs as [string, string][]).toString()}` : ''
}

export const getOpportunities = (filters: { type?: string; scope?: string } = {}) =>
  request<OpportunityCard[]>(`/api/opportunities${query(filters)}`)
export const getOpportunity = (id: string) => request<OpportunityFull>(`/api/opportunities/${encodeURIComponent(id)}`)
export const getEvents = (filters: { when?: string; topic?: string; cost?: string; mode?: string } = {}) =>
  request<EventsOut>(`/api/events${query(filters)}`)
export const getCommunities = () => request<Community[]>('/api/communities')
// A plain link: the browser downloads the calendar file itself.
export const calendarUrl = (id: string) => `${apiBase()}/api/events/${encodeURIComponent(id)}/calendar.ics`

/* ---------- Admin (Phase 7) ---------- */

export type EligibilityRules = {
  min_age?: number
  max_age?: number
  required_skills?: string[]
  mandatory_skills?: string[]
  any_of_skills?: string[]
  goal_tags?: string[]
  location?: string[]
  education?: string[]
}

export type AdminOpportunity = OpportunityFull & {
  published: boolean // public right now
  require_verification: boolean
  is_verified: boolean
  verified_by: string | null
  eligibility_rules: EligibilityRules | null
  needs_recheck: boolean
}

// What the admin form sends (the server checks every field again).
export type OpportunityForm = {
  title: string
  organisation: string | null
  type: string
  status: string
  event_type: string | null
  event_start: string | null
  event_end: string | null
  venue: string | null
  city: string | null
  mode: string | null
  cost: string | null
  price_note: string | null
  registration_url: string | null
  organiser_community: string | null
  topics: string[]
  recurrence_note: string | null
  description: string | null
  eligibility_text: string | null
  eligibility_rules: EligibilityRules | null
  benefits: string | null
  location_scope: string | null
  deadline: string | null
  deadline_note: string | null
  application_url: string | null
  source_url: string | null
  source_type: string | null
}

export type Draft = {
  fields: Partial<Record<string, string | null>>
  evidence: Record<string, { quote: string | null; found: boolean }>
  warnings: string[]
  source_url: string | null
}

export type AdminMentor = { id: string; name: string; title: string | null; areas: string[]; whatsapp_number: string; available_hours: string | null; is_active: boolean; request_count: number }
export type MentorForm = { name: string; title: string | null; areas: string[]; whatsapp_number: string; available_hours: string | null; is_active: boolean }
export type MentorRequestRow = { id: string; created_at: string; mentor: string; learner: string; summary: string | null }
export type AdminReview = {
  id: string; project: string; learner: string; status: string; ai_score: number | null; final_score: number | null; score: number | null
  reviewed_by_mentor: boolean; repo_url: string | null; writeup: string | null; ai_review: { summary?: string } | null; submitted_at: string
}
export type AdminLesson = { id: string; track: string; module: number; title: string; video_youtube_id: string | null; video_title: string | null; video_creator: string | null; video_url: string | null }

const admin = { auth: true as const }
export const adminOpportunities = () => request<AdminOpportunity[]>('/api/admin/opportunities', admin)
export const adminExtract = (input: { url?: string; text?: string }) =>
  request<Draft>('/api/admin/opportunities/extract', { method: 'POST', body: input, ...admin, timeoutMs: AI_TIMEOUT_MS })
export const adminCreateOpportunity = (form: OpportunityForm) => request<AdminOpportunity>('/api/admin/opportunities', { method: 'POST', body: form, ...admin })
export const adminSaveOpportunity = (id: string, form: OpportunityForm) =>
  request<AdminOpportunity>(`/api/admin/opportunities/${id}`, { method: 'PUT', body: form, ...admin })
export const adminOpportunityAction = (id: string, action: 'publish' | 'unpublish' | 'recheck' | 'close' | 'duplicate', checked = false) =>
  request<AdminOpportunity & { alerts?: AlertSummary }>(`/api/admin/opportunities/${id}/${action}`, {
    method: 'POST',
    body: action === 'publish' || action === 'recheck' ? { checked_official_source: checked } : undefined,
    ...admin,
  })
export const adminMentors = () => request<AdminMentor[]>('/api/admin/mentors', admin)
export const adminSaveMentor = (form: MentorForm, id?: string) =>
  request<AdminMentor>(id ? `/api/admin/mentors/${id}` : '/api/admin/mentors', { method: id ? 'PUT' : 'POST', body: form, ...admin })
export const adminMentorRequests = () => request<MentorRequestRow[]>('/api/admin/mentor-requests', admin)
export const adminReviews = () => request<AdminReview[]>('/api/admin/submissions', admin)
export const adminScoreReview = (id: string, final_score: number | null, reviewed_by_mentor: boolean) =>
  request<AdminReview>(`/api/admin/submissions/${id}`, { method: 'PUT', body: { final_score, reviewed_by_mentor }, ...admin })
export const adminLessons = () => request<AdminLesson[]>('/api/admin/lessons', admin)
export const adminSetVideo = (id: string, video: { video_youtube_id: string | null; video_title: string | null; video_creator: string | null }) =>
  request<AdminLesson>(`/api/admin/lessons/${id}`, { method: 'PUT', body: video, ...admin })

/* ---------- Matching and WhatsApp (Phase 8) ---------- */

export type ModuleSuggestion = { skill: string; module_id: string | null; module_title: string | null; track_slug: string | null; track_title: string | null }

export type MatchOut = {
  eligible: boolean
  score: number
  score_if_skills_added: number
  reasons_failed: string[]
  matched_skills: string[]
  missing_skills: string[]
  suggestions: ModuleSuggestion[]
  explanation: string
  has_profile_text: boolean
}

export type MatchedItem = OpportunityCard & { score: number; matched_skills: string[]; missing_skills: string[]; explanation: string }

export const getMatch = (id: string) => request<MatchOut>(`/api/opportunities/${encodeURIComponent(id)}/match`, { auth: true })
export const getMatches = () => request<MatchedItem[]>('/api/matches', { auth: true })

export type AlertSummary = { matched: number; alerts: number; sent: number; queued: number; failed: number; error?: string }
export type WhatsappLog = {
  configured: boolean
  template_set: boolean
  event_template_set: boolean
  opted_in: number
  counts: { queued: number; sent: number; delivered: number; failed: number }
  rows: { id: string; created_at: string; learner: string | null; item: string | null; template: string | null; status: string; error: string | null }[]
}
export const adminWhatsapp = () => request<WhatsappLog>('/api/admin/whatsapp', admin)
export const adminRunAlerts = () => request<AlertSummary>('/api/admin/alerts/run', { method: 'POST', ...admin, timeoutMs: AI_TIMEOUT_MS })
export const adminSendQueued = () => request<{ sent: number; failed: number; still_queued: number }>('/api/admin/whatsapp/send-queued', { method: 'POST', ...admin, timeoutMs: AI_TIMEOUT_MS })

/* ---------- Admin overview and users (Phase 9) ---------- */

export type AdminStats = {
  impact: {
    users: number; whatsapp_opt_ins: number; event_alert_opt_ins: number; lessons_completed: number; projects_passed: number
    matches: number; alerts_sent: number; mentor_chats: number; opportunities_listed: number; events_listed: number
  }
  attention: {
    drafts: { id: string; title: string; type: string }[]
    draft_count: number
    closing_soon: { id: string; title: string; deadline: string }[]
    needs_recheck: { id: string; title: string }[]
    stale_after_days: number
    failed_messages: number
    submissions_to_review: number
  }
  ai_usage: { requests_today: number; from_backup_model: number; daily_limit: number | null; left_after_last_call: number | null; backup_model_set: boolean }
  services: { database: boolean; ai: boolean; whatsapp: boolean; whatsapp_webhook_secret: boolean; mentor_available: boolean }
}
export type Tally = { label: string; count: number }
export type AdminUsers = {
  total: number
  by_track: Tally[]
  by_lga: Tally[]
  by_device: Tally[]
  users: { name: string; username: string; lga: string | null; track: string | null; lessons_completed: number; joined: string | null }[]
}
export const adminStats = () => request<AdminStats>('/api/admin/stats', admin)
export const adminUsers = (q: string) => request<AdminUsers>(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`, admin)

/* ---------- Learn: the course video, chapters and certificate (Phase 15) ---------- */

export type CourseChapter = { id: string; position: number; title: string; start_seconds: number; summary: string | null; done: boolean }
export type CourseVideo = {
  id: string
  kind: 'main' | 'starter' | 'extra'
  youtube_id: string
  title: string
  creator: string
  embeddable: boolean
  watch_url: string
  position_seconds?: number | null // where this learner stopped (null for a visitor)
  chapters: CourseChapter[]
}
export type CourseProgress = {
  done: number
  total: number
  percent: number
  continue_from: { id: string; position: number; title: string; start_seconds: number } | null
  complete: boolean
  next?: { id: string; position: number; title: string; start_seconds: number } | null // the first chapter not ticked yet
  needed_for_certificate?: number // 80% of the chapters, rounded up
  enough_for_certificate?: boolean
}
export type Course = {
  track: { slug: string; title: string }
  videos: CourseVideo[]
  progress: CourseProgress | null
  go_deeper: { label: string; url: string; note?: string }[]
}
export type CertificateData = {
  code: string
  full_name: string
  track: string
  track_slug: string
  issued_at: string
  status: 'issued' | 'revoked'
  valid: boolean
  issued_by: string
  signed_by: string
  signed_title: string
  demo?: boolean // true for the sample certificate of a demo account
}
export type CertificateStatus = {
  items: { key: string; label: string; met: boolean; detail: string }[]
  eligible: boolean
  certificate: CertificateData | null
  profile_name: string
}
export const getCourse = (slug: string) => request<Course>(`/api/tracks/${encodeURIComponent(slug)}/course`, { auth: 'optional' })
export const tickChapter = (chapterId: string, done: boolean) =>
  request<CourseProgress>(`/api/chapters/${chapterId}/progress`, { method: 'PUT', body: { done }, auth: true })
export const getCertificateStatus = (slug: string) => request<CertificateStatus>(`/api/tracks/${encodeURIComponent(slug)}/certificate`, { auth: true })
export const issueCertificate = (slug: string, fullName: string, confirm: boolean) =>
  request<CertificateData>(`/api/tracks/${encodeURIComponent(slug)}/certificate`, { method: 'POST', body: { full_name: fullName, confirm }, auth: true })
export const getMyCertificates = () => request<CertificateData[]>('/api/me/certificates', { auth: true })
export const verifyCertificate = (code: string) => request<CertificateData>(`/api/verify/${encodeURIComponent(code)}`)
export const certificateQrUrl = (code: string) => `${apiBase()}/api/verify/${encodeURIComponent(code)}/qr.svg`

/* ---------- Build Portfolio (Phase 15) ---------- */

export type Brief = {
  id: string
  role: string
  level: 'beginner' | 'intermediate' | 'capstone'
  level_label: string
  title: string
  client: string
  est_hours: number | null
  skills: string[]
  tools: string[]
  problem?: string
  why_it_matters?: string
  resources?: { label: string; url: string; note?: string }[]
  deliverables?: string[]
  acceptance?: string[]
  practice_note?: string
  links_checked?: boolean // false: nobody has opened this brief's links yet
}
export type Milestone = { key: string; title: string; done: boolean }
export type PortfolioReview = {
  criteria: { criterion: string; met: boolean; note: string }[]
  met: number
  of: number
  strengths: string[]
  fixes: string[]
  summary: string
  ready: boolean
  needed: number
  note: string
}
export type CaseStudy = { problem: string; tools: string; what_i_did: string; result: string }
export type BuildProject = {
  id: string
  brief: Brief
  status: 'in_progress' | 'needs_work' | 'ready' | 'approved'
  milestones: Milestone[]
  milestones_done: number
  repo_url: string | null
  live_url: string | null
  description: string | null
  screenshot_url: string | null
  screenshot_path: string | null
  review: PortfolioReview | null
  admin_note: string | null
  counts_for_portfolio: boolean
  case_study: CaseStudy | null
  case_study_draft: CaseStudy | null
  case_study_approved: boolean
  setup_guide_md?: string
  coach_history?: ChatMessage[]
}
export type BuildRole = {
  slug: string
  title: string
  track_slug: string
  employers_look_for: string[]
  items: {
    level: 'beginner' | 'intermediate' | 'capstone'
    level_label: string
    brief: Brief | null
    project: { id: string; status: BuildProject['status']; milestones_done: number } | null
    counts: boolean
  }[]
  ready: number
  total: number
}
export type BuildHub = {
  roles: { slug: string; title: string; track_slug: string; employers_look_for: string[] }[]
  target_role: string | null // follows the active track
  needs_track?: boolean // no active track yet: no role, no checklist
  active_track?: { slug: string; title: string } | null
  role: BuildRole | null
  milestones: { key: string; title: string; help: string }[]
  setup_guide_md: string
  guides: { github_profile: string; linkedin: string; interview: string }
  profile: { headline: string; github_url: string; linkedin_url: string; skills: string[]; show_contact: boolean; bio: string; portfolio_public: boolean; username: string }
  certificates?: string[]
}
export type PortfolioDetails = { headline: string; bio: string; github_url: string; linkedin_url: string; skills: string[]; show_contact: boolean; portfolio_public: boolean }
export type CvEntry = { title: string; place: string; dates: string; details: string }
export type CvDoc = {
  name: string
  email: string
  phone: string
  location: string
  github: string
  linkedin: string
  summary: string
  skills: string[]
  projects: { id: string; title: string; bullets: string[]; include: boolean }[]
  certificates: string[]
  education: CvEntry[]
  experience: CvEntry[]
  volunteering: CvEntry[]
}
export const getBuildHub = () => request<BuildHub>('/api/build', { auth: true })
export const startProject = (briefId: string) => request<BuildProject>(`/api/build/briefs/${briefId}/start`, { method: 'POST', auth: true })
export const getBuildProject = (id: string) => request<BuildProject>(`/api/build/projects/${id}`, { auth: true })
export const tickMilestone = (id: string, key: string, done: boolean) =>
  request<{ milestones: Milestone[]; milestones_done: number }>(`/api/build/projects/${id}/milestones/${key}`, { method: 'PUT', body: { done }, auth: true })
export const submitBuildProject = (id: string, body: { repo_url: string | null; live_url: string | null; description: string; screenshot_path: string | null }) =>
  request<BuildProject>(`/api/build/projects/${id}/submit`, { method: 'POST', body, auth: true, timeoutMs: AI_TIMEOUT_MS })
export const streamCoach = (projectId: string, message: string, onEvent: (event: ChatEvent) => void) =>
  streamChat(`/api/build/projects/${projectId}/coach/stream`, { message }, onEvent)
export const draftCaseStudy = (id: string) => request<{ draft: CaseStudy }>(`/api/build/projects/${id}/case-study/draft`, { method: 'POST', auth: true, timeoutMs: AI_TIMEOUT_MS })
export const saveCaseStudy = (id: string, body: CaseStudy & { approved: boolean }) =>
  request<{ case_study: CaseStudy; case_study_approved: boolean }>(`/api/build/projects/${id}/case-study`, { method: 'PUT', body, auth: true })
export const draftLinkedIn = () => request<{ headline: string; about: string }>('/api/build/linkedin-draft', { method: 'POST', auth: true, timeoutMs: AI_TIMEOUT_MS })
export const savePortfolioDetails = (body: PortfolioDetails) => request<{ saved: boolean; portfolio_public: boolean; username: string }>('/api/build/portfolio', { method: 'PUT', body, auth: true })
export const getCv = () => request<{ cv: CvDoc; saved: boolean }>('/api/build/cv', { auth: true })
export const saveCv = (cv: CvDoc) => request<{ saved: boolean }>('/api/build/cv', { method: 'PUT', body: cv, auth: true })
export const draftCvSummary = () => request<{ summary: string }>('/api/build/cv/summary-draft', { method: 'POST', auth: true, timeoutMs: AI_TIMEOUT_MS })
export const draftCvBullets = (projectId: string) =>
  request<{ bullets: string[] }>('/api/build/cv/bullets-draft', { method: 'POST', body: { project_id: projectId }, auth: true, timeoutMs: AI_TIMEOUT_MS })

/* ---------- Public portfolio (extended in Phase 15) ---------- */

export type PublicPortfolio = {
  name: string
  username: string
  bio: string | null
  track: string | null
  skills: { name: string; level: string; evidence: { project: string | null; score: number | null; link: string | null } | null }[]
  projects: { project: string; score: number; link: string | null; summary: string | null; label: string }[]
  lessons_completed: number
  is_public: boolean
  is_owner: boolean
  headline: string | null
  target_role: string | null
  links: { github: string | null; linkedin: string | null }
  self_skills: string[]
  case_studies: {
    title: string
    level: string
    client: string
    case_study: CaseStudy | null
    repo_url: string | null
    live_url: string | null
    screenshot_url: string | null
    approved_by_team: boolean
    tools: string[]
  }[]
  certificates: { code: string; track: string; issued_at: string }[]
  contact: { email: string } | null
}

/* ---------- Admin: course videos, briefs, capstones, certificates (Phase 15) ---------- */

export type AdminCourseTrack = { slug: string; title: string; videos: CourseVideo[] }
export type AdminBrief = Brief & { is_verified: boolean; verified_at: string | null }
export type AdminCapstone = {
  id: string
  learner: string
  username: string
  title: string
  level: string
  role: string
  status: string
  repo_url: string | null
  live_url: string | null
  description: string | null
  screenshot_url: string | null
  review: PortfolioReview | null
  admin_note: string | null
  acceptance: string[]
}
export type AdminCertificate = CertificateData & { id: string; username: string; revoked_reason: string | null }
export type BriefForm = {
  role: string
  level: string
  title: string
  client: string
  problem: string
  why_it_matters: string
  resources: { label: string; url: string; note: string }[]
  deliverables: string[]
  acceptance: string[]
  tools: string[]
  skills: string[]
  est_hours: number | null
  is_verified: boolean
}
export const adminCourse = () => request<AdminCourseTrack[]>('/api/admin/course', admin)
export const adminParseChapters = (text: string) => request<{ title: string; start_seconds: number }[]>('/api/admin/course/parse-chapters', { method: 'POST', body: { text }, ...admin })
export const adminSaveChapters = (videoId: string, chapters: { id?: string; title: string; start_seconds: number; summary: string | null }[]) =>
  request<CourseVideo>(`/api/admin/videos/${videoId}/chapters`, { method: 'PUT', body: { chapters }, ...admin })
export const adminPatchVideo = (videoId: string, body: { embeddable?: boolean }) => request<CourseVideo>(`/api/admin/videos/${videoId}`, { method: 'PATCH', body, ...admin })
export const adminBriefs = () => request<AdminBrief[]>('/api/admin/briefs', admin)
export const adminSaveBrief = (id: string | null, body: BriefForm) =>
  request<AdminBrief>(id ? `/api/admin/briefs/${id}` : '/api/admin/briefs', { method: id ? 'PUT' : 'POST', body, ...admin })
export const adminCapstones = () => request<AdminCapstone[]>('/api/admin/portfolio-projects', admin)
export const adminDecide = (id: string, decision: 'approve' | 'needs_work', note: string) =>
  request<{ status: string }>(`/api/admin/portfolio-projects/${id}/decision`, { method: 'POST', body: { decision, note }, ...admin })
export const adminCertificates = () => request<AdminCertificate[]>('/api/admin/certificates', admin)
export const adminFixCertificateName = (id: string, fullName: string) => request<CertificateData>(`/api/admin/certificates/${id}`, { method: 'PATCH', body: { full_name: fullName }, ...admin })
export const adminRevokeCertificate = (id: string, reason: string) => request<CertificateData>(`/api/admin/certificates/${id}/revoke`, { method: 'POST', body: { reason }, ...admin })
export const adminRestoreCertificate = (id: string) => request<CertificateData>(`/api/admin/certificates/${id}/restore`, { method: 'POST', ...admin })

/* ---------- Demo mode (Phase 16) ---------- */

export type DemoStarted = { token: string; expires_at: string; user_id: string }
export const startDemo = (restartToken: string | null) =>
  request<DemoStarted>('/api/demo/start', { method: 'POST', body: restartToken ? { restart_token: restartToken } : {}, timeoutMs: WAKE_UP_MS })
export const getDemoSession = () => request<{ active: boolean; expires_at: string }>('/api/demo/session', { auth: true, timeoutMs: WAKE_UP_MS })
export const endDemoSession = () => request<{ ended: boolean }>('/api/demo/session', { method: 'DELETE', auth: true })

/* ---------- What the website needs to word itself truthfully (Phase 17) ---------- */

export type PublicConfig = { require_verification: boolean; demo_enabled: boolean }
export const getPublicConfig = () => request<PublicConfig>('/api/config')

/* ---------- Admin: flyers (Phase 17) ---------- */

// The picture itself is the request body (its type is the Content-Type), so there is no file name for anyone to misuse.
export async function adminUploadFlyer(id: string, file: File): Promise<AdminOpportunity> {
  if (API_MISSING) throw new ApiError(API_MISSING_MESSAGE)
  const token = await accessToken()
  if (!token) throw new ApiError('Please log in to continue.', 401)
  let response: Response
  try {
    response = await apiFetch(`/api/admin/opportunities/${encodeURIComponent(id)}/image`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type },
      body: file,
    })
  } catch {
    throw new ApiError('Could not reach the server. Is the backend running?')
  }
  if (!response.ok) {
    let detail: string | null = null
    try {
      detail = messageFromDetail((await response.json()).detail)
    } catch {
      // not JSON
    }
    throw new ApiError(detail ?? `The upload failed (code ${response.status}).`, response.status)
  }
  forgetEverything()
  return (await response.json()) as AdminOpportunity
}
export const adminRemoveFlyer = (id: string) => request<AdminOpportunity>(`/api/admin/opportunities/${id}/image`, { method: 'DELETE', ...admin })
export const adminFetchFlyer = (id: string) => request<AdminOpportunity>(`/api/admin/opportunities/${id}/image/fetch`, { method: 'POST', timeoutMs: 30000, ...admin })

/* ---------- Learning state: the one active track, where I stopped (Phase 21) ---------- */

export type NextChapter = { id: string; position: number; title: string; start_seconds: number }
export type PlanItem = {
  level: 'beginner' | 'intermediate' | 'capstone'
  level_label: string
  start_after_chapter: number | null
  when_to_start: string // "after chapter 18"
  brief_id: string | null
  title: string | null
  description: string | null
  client: string | null
  project_id: string | null
  status: 'not_started' | 'in_progress' | 'in_review' | 'done' | 'coming_soon'
  status_label: string
}
export type PortfolioPlan = { role: { slug: string; title: string }; items: PlanItem[]; ready: number; total: number }
export type WhatsNextGuide = { show: boolean; steps: { key: string; title: string; done: boolean; detail: string; to: string }[] }
export type LearningState = {
  active_track: { slug: string; title: string; level: string | null } | null
  recommended?: { slug: string; title: string } | null
  chapters?: { done: number; total: number; percent: number; needed: number; enough: boolean; next: NextChapter | null; video_id: string | null; position_seconds: number }
  quizzes?: { passed: number; total: number }
  checklist?: PortfolioPlan | null
  whats_next?: WhatsNextGuide
  lessons?: { done: number; total: number; next: { id: string; title: string } | null }
}
export const getLearning = () => request<LearningState>('/api/me/learning', { auth: true })
// "Start learning" / "Change track": saved on the server at once. confirmSwitch is needed when another track is active.
export const setActiveTrack = (slug: string, confirmSwitch = false) =>
  request<LearningState>('/api/me/active-track', { method: 'PUT', body: { slug, confirm_switch: confirmSwitch }, auth: true })

// The video position is saved often (every ~15 seconds), so it must NOT wipe the page memory each time (request() does that after a save).
// Leaving the page: `keepalive` lets the browser finish the request even while the page closes.
export async function saveVideoPosition(videoId: string, seconds: number, leaving = false): Promise<void> {
  if (API_MISSING) return
  const token = await accessToken()
  if (!token) return
  try {
    await apiFetch(`/api/videos/${encodeURIComponent(videoId)}/position`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ seconds: Math.max(0, Math.round(seconds * 10) / 10) }),
      keepalive: leaving,
    })
    if (leaving) forgetEverything() // the next page must read the new position from the server
  } catch {
    // a missed save is retried by the next one
  }
}

// Wakes the backend while the visitor is still reading the landing page (the free Render plan sleeps and needs about 30 seconds), so the
// first real request (the demo, a login) does not have to wait for it. Never fails loudly.
export function wakeBackend(): void {
  if (API_MISSING) return
  void apiFetch('/api/health').catch(() => undefined)
}
