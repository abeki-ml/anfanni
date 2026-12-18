// Turning dates from the server into plain words. Everything is shown in Nigerian time (West Africa Time).

const ZONE = 'Africa/Lagos'

// "2027-03-30" is a calendar day, not a moment, so it is read at noon UTC and never shifts to another day.
export function formatDay(dateOnly: string, withYear = true): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(
    new Date(`${dateOnly}T12:00:00Z`),
  )
}

export function formatMoment(iso: string, withTime: boolean): string {
  const date = new Date(iso)
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: ZONE }).format(date)
  if (!withTime) return day
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: ZONE }).format(date)
  return `${day}, ${time}`
}

// "Fri 18 Dec 2026" or "Fri 18 Dec 2026 to Sat 19 Dec 2026" (the time is only shown when the organiser announced it).
export function formatEventWhen(start: string, end: string | null, timeKnown: boolean): string {
  const first = formatMoment(start, timeKnown)
  if (!end) return first
  const startDay = formatMoment(start, false)
  const endDay = formatMoment(end, false)
  if (startDay === endDay) return first
  return `${first} to ${formatMoment(end, false)}`
}

// Calendar parts in Nigerian time, for the admin form: { date: "2026-12-18", time: "09:00" }
export function watParts(iso: string | null, timeKnown: boolean): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const shifted = new Date(new Date(iso).getTime() + 60 * 60 * 1000).toISOString() // UTC + 1 hour = WAT
  return { date: shifted.slice(0, 10), time: timeKnown ? shifted.slice(11, 16) : '' }
}

export function formatChecked(iso: string | null): string | null {
  if (!iso) return null
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: ZONE }).format(new Date(iso))
}

export const TYPE_LABELS: Record<string, string> = {
  grant: 'Grant',
  government_programme: 'Government programme',
  internship: 'Internship',
  fellowship: 'Fellowship',
  training: 'Training',
  job: 'Job',
  competition: 'Competition',
  event: 'Event',
}

export const SCOPE_LABELS: Record<string, string> = { kwara: 'Kwara', nigeria: 'Nigeria', remote_global: 'Remote / global' }
export const MODE_LABELS: Record<string, string> = { in_person: 'In person', online: 'Online', hybrid: 'Hybrid' }
export const COST_LABELS: Record<string, string> = { free: 'Free', paid: 'Paid', unknown: 'Cost not stated' }
export const SOURCE_LABELS: Record<string, string> = { official: 'Official source', news: 'News report', aggregator: 'Listing site' }

export const EVENT_TOPICS = [
  'ai', 'machine learning', 'data', 'web', 'cloud', 'cybersecurity', 'design', 'startups', 'women in tech', 'careers', 'education', 'policy', 'web3', 'google', 'general tech',
]

export function titleCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
