// All calls from the website to our backend live in this one file.
// (Later phases add more functions here, e.g. getTracks(), getOpportunities().)

import { supabase } from './supabase'
import { forgetEverything } from './useLoad'

// Where the backend lives. In development it is the FastAPI server on your laptop.
// To point at a different server later, set VITE_API_URL in frontend/.env.local.
const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/$/, '')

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

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean | 'optional'; timeoutMs?: number } = {},
): Promise<T> {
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
    // Something was saved: whatever pages remembered may now be out of date, so forget it all (see useLoad.ts).
    // (The AI chat does not come through here: it has its own streaming call below, and changes nothing a page remembers.)
    if (options.method && options.method !== 'GET') forgetEverything()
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
    const response = await fetch(`${API_URL}${path}`, {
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
export const getPortfolio = (username: string) => request<PortfolioOut>(`/api/portfolio/${encodeURIComponent(username)}`, { auth: 'optional' })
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
  verified: boolean
  description: string | null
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
export const calendarUrl = (id: string) => `${API_URL}/api/events/${encodeURIComponent(id)}/calendar.ics`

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
