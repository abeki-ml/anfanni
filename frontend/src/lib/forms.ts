// Rules and choices for the sign-up and profile forms. Pure functions, easy to test.
// The same rules are checked AGAIN on the backend (never trust the browser alone).

import type { ProfileInput } from './api'

export const LGAS = [
  'Asa', 'Baruten', 'Edu', 'Ekiti', 'Ifelodun', 'Ilorin East', 'Ilorin South', 'Ilorin West',
  'Irepodun', 'Isin', 'Kaiama', 'Moro', 'Offa', 'Oke-Ero', 'Oyun', 'Pategi',
] // the 16 Local Government Areas of Kwara State

export const AGE_RANGES = [
  { value: '18-24', label: '18 to 24' },
  { value: '25-29', label: '25 to 29' },
  { value: '30-35', label: '30 to 35' },
  { value: '36+', label: '36 or older' },
]

export const EDUCATION_LEVELS = [
  { value: 'secondary', label: 'Secondary school (SSCE)' },
  { value: 'nce', label: 'NCE' },
  { value: 'ond', label: 'OND' },
  { value: 'hnd', label: 'HND' },
  { value: 'bachelors', label: "Bachelor's degree" },
  { value: 'postgraduate', label: 'Postgraduate degree' },
  { value: 'other', label: 'Other' },
]

// Wording approved by Faridat (AGENT_BRIEF.md Sections 7.1 and 22).
export const WHATSAPP_OPT_IN_TEXT =
  'Yes, send me opportunities that match my profile on WhatsApp. I can stop anytime by replying STOP or changing my settings.'
export const EVENT_OPT_IN_TEXT = 'Also send me tech events in Kwara on WhatsApp.'

/* ---------- WhatsApp number ---------- */

const E164 = /^\+[1-9]\d{7,14}$/ // "+", then 8 to 15 digits. Example: +2348012345678

// Turns what people type (08012345678, 0801 234 5678, 2348012345678, 00234...) into +2348012345678.
// If it cannot tell, it returns the cleaned text, and validation will then explain the problem.
export function normalizeWhatsApp(raw: string): string {
  const cleaned = raw.replace(/[\s\-().]/g, '')
  if (cleaned === '') return ''
  if (cleaned.startsWith('+')) return cleaned
  if (cleaned.startsWith('00')) return `+${cleaned.slice(2)}`
  if (/^0\d{10}$/.test(cleaned)) return `+234${cleaned.slice(1)}` // Nigerian local format
  if (/^234\d{10}$/.test(cleaned)) return `+${cleaned}`
  return cleaned
}

export function isValidWhatsApp(normalised: string): boolean {
  return E164.test(normalised)
}

/* ---------- The profile form ---------- */

export type ProfileFormValues = {
  full_name: string
  whatsapp_number: string
  whatsapp_opt_in: boolean
  event_alerts_opt_in: boolean
  lga: string
  age_range: string
  education_level: string
}

export const emptyProfileForm: ProfileFormValues = {
  full_name: '',
  whatsapp_number: '',
  whatsapp_opt_in: false, // unticked by default (Section 7.1)
  event_alerts_opt_in: false,
  lga: '',
  age_range: '',
  education_level: '',
}

export type FormErrors<T> = Partial<Record<keyof T | 'privacy_consent', string>>

export function validateProfileForm(values: ProfileFormValues): FormErrors<ProfileFormValues> {
  const errors: FormErrors<ProfileFormValues> = {}
  const name = values.full_name.trim()
  if (name.length < 2) errors.full_name = 'Enter your full name.'
  else if (name.length > 100) errors.full_name = 'Your name is too long (100 letters at most).'

  const number = normalizeWhatsApp(values.whatsapp_number)
  if (number !== '' && !isValidWhatsApp(number)) {
    errors.whatsapp_number = 'Enter a valid number, for example 08012345678 or +2348012345678.'
  }
  if (values.whatsapp_opt_in && number === '') {
    errors.whatsapp_number = 'Add your WhatsApp number to receive alerts on WhatsApp.'
  }
  if (!values.age_range) errors.age_range = 'Choose your age range.'
  if (!values.education_level) errors.education_level = 'Choose your highest education.'
  return errors
}

// Turns the form into exactly what the backend expects.
export function toProfileInput(values: ProfileFormValues, privacyConsent: boolean): ProfileInput {
  const number = normalizeWhatsApp(values.whatsapp_number)
  return {
    full_name: values.full_name.trim(),
    whatsapp_number: number === '' ? null : number,
    whatsapp_opt_in: values.whatsapp_opt_in,
    event_alerts_opt_in: values.whatsapp_opt_in && values.event_alerts_opt_in, // events need WhatsApp alerts on
    lga: values.lga === '' ? null : values.lga,
    age_range: values.age_range,
    education_level: values.education_level,
    privacy_consent: privacyConsent,
  }
}

/* ---------- Sign up and log in ---------- */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const MIN_PASSWORD_LENGTH = 8

export function validateEmail(email: string): string | undefined {
  return EMAIL.test(email.trim()) ? undefined : 'Enter a valid email address.'
}

export function validatePassword(password: string): string | undefined {
  return password.length >= MIN_PASSWORD_LENGTH ? undefined : `Use at least ${MIN_PASSWORD_LENGTH} characters.`
}

// Turns Supabase's technical errors into plain English.
export function friendlyAuthError(error: { code?: string; message?: string; status?: number }): string {
  switch (error.code) {
    case 'invalid_credentials':
      return 'Wrong email or password.'
    case 'user_already_exists':
    case 'email_exists':
      return 'An account with this email already exists. Log in instead.'
    case 'weak_password':
      return 'Choose a stronger password.'
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'Too many attempts. Please wait a few minutes and try again.'
    case 'email_not_confirmed':
      return 'Please confirm your email first. Check your inbox.'
  }
  if (error.message === 'Invalid login credentials') return 'Wrong email or password.'
  if (error.message === 'User already registered') return 'An account with this email already exists. Log in instead.'
  if (/fetch|network|import/i.test(error.message ?? '')) return 'Could not reach the login service. Check your connection, reload the page and try again.'
  return 'Something went wrong. Please try again.'
}

// After logging in we may send people back to the page they wanted ("?next=/profile").
// ONLY same-site paths are allowed, otherwise a crafted link could send you to a fake website.
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null
  return next
}
