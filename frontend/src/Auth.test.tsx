// The log-in and sign-up forms: validation, the exact data sent to the backend, and friendly errors.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderApp } from './test-utils'

// Pretend login service (Supabase). We control what each call answers.
const auth = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  getSession: vi.fn(),
}))
vi.mock('./lib/supabase', () => ({ supabase: { auth }, SUPABASE_NOT_SET_UP: 'Login is not set up yet.' }))

const savedProfile = {
  id: '11111111-1111-1111-1111-111111111111',
  email: 'aisha@example.com',
  full_name: 'Aisha Bello',
  username: 'aisha-bello-3fa9',
  whatsapp_number: '+2348012345678',
  whatsapp_opt_in: true,
  event_alerts_opt_in: false,
  lga: null,
  age_range: '18-24',
  education_level: 'ond',
  role: 'learner',
  created_at: '2026-12-18T10:00:00Z',
}

let fetchMock: ReturnType<typeof vi.fn>

// The login page is downloaded on demand, so wait until it has appeared before the test looks at it.
async function openAuth(path: string) {
  renderApp(path)
  await screen.findByRole('heading', { level: 1 })
}

beforeEach(() => {
  auth.signUp.mockReset()
  auth.signInWithPassword.mockReset()
  auth.getSession.mockReset().mockResolvedValue({ data: { session: { access_token: 'tok' } } })
  fetchMock = vi.fn(async () => new Response(JSON.stringify(savedProfile), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  window.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const tick = (label: RegExp) => fireEvent.click(screen.getByLabelText(label))

function fillSignupForm() {
  type('Email', ' aisha@example.com ')
  type('Password', 'correct-horse')
  type('Full name', 'Aisha Bello')
  type('WhatsApp number', '08012345678')
  type('Age range', '18-24')
  type('Highest education', 'ond')
}

describe('log in', () => {
  it('shows what is missing and does not call the login service', async () => {
    await openAuth('/auth')
    fireEvent.click(document.querySelector('button[type=submit]')!)
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(screen.getByText('Enter your password.')).toBeTruthy()
    expect(auth.signInWithPassword).not.toHaveBeenCalled()
  })

  it('sends the cleaned email and the password', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null })
    await openAuth('/auth')
    type('Email', ' aisha@example.com ')
    type('Password', 'correct-horse')
    fireEvent.click(document.querySelector('button[type=submit]')!)
    await waitFor(() =>
      expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: 'aisha@example.com', password: 'correct-horse' }),
    )
  })

  it('explains a wrong password in plain English', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: 'invalid_credentials', message: 'Invalid login credentials' } })
    await openAuth('/auth')
    type('Email', 'aisha@example.com')
    type('Password', 'wrong-password')
    fireEvent.click(document.querySelector('button[type=submit]')!)
    expect(await screen.findByText('Wrong email or password.')).toBeTruthy()
  })
})

describe('sign up', () => {
  it('asks for everything that is required, including the privacy notice', async () => {
    await openAuth('/auth?mode=signup')
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(screen.getByText('Use at least 8 characters.')).toBeTruthy()
    expect(screen.getByText('Enter your full name.')).toBeTruthy()
    expect(screen.getByText('Choose your age range.')).toBeTruthy()
    expect(screen.getByText('Choose your highest education.')).toBeTruthy()
    expect(screen.getByText(/accept the privacy notice to create an account/i)).toBeTruthy()
    expect(auth.signUp).not.toHaveBeenCalled()
  })

  it('keeps both WhatsApp boxes unticked by default, and events locked until WhatsApp is ticked', async () => {
    await openAuth('/auth?mode=signup')
    const whatsapp = screen.getByLabelText(/Yes, send me opportunities/) as HTMLInputElement
    const events = screen.getByLabelText(/Also send me tech events/) as HTMLInputElement
    expect(whatsapp.checked).toBe(false)
    expect(events.checked).toBe(false)
    expect(events.disabled).toBe(true)

    tick(/Yes, send me opportunities/)
    expect(events.disabled).toBe(false)
    tick(/Also send me tech events/)
    expect(events.checked).toBe(true)

    tick(/Yes, send me opportunities/) // switching WhatsApp off switches events off too
    expect(events.checked).toBe(false)
    expect(events.disabled).toBe(true)
  })

  it('shows the approved WhatsApp wording', async () => {
    await openAuth('/auth?mode=signup')
    expect(
      screen.getByText(
        'Yes, send me opportunities that match my profile on WhatsApp. I can stop anytime by replying STOP or changing my settings.',
      ),
    ).toBeTruthy()
    expect(screen.getByText('Also send me tech events in Kwara on WhatsApp.')).toBeTruthy()
  })

  it('creates the login, then saves the profile with a cleaned-up WhatsApp number', async () => {
    auth.signUp.mockResolvedValue({ data: { session: { access_token: 'tok' } }, error: null })
    await openAuth('/auth?mode=signup')
    fillSignupForm()
    tick(/Yes, send me opportunities/)
    tick(/I have read and accept/)
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(auth.signUp).toHaveBeenCalledWith({
      email: 'aisha@example.com',
      password: 'correct-horse',
      options: { data: { full_name: 'Aisha Bello' } },
    })

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/api\/me$/)
    expect(options.method).toBe('PUT')
    expect((options.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(JSON.parse(options.body as string)).toEqual({
      full_name: 'Aisha Bello',
      whatsapp_number: '+2348012345678', // typed as 08012345678
      whatsapp_opt_in: true,
      event_alerts_opt_in: false,
      lga: null,
      age_range: '18-24',
      education_level: 'ond',
      privacy_consent: true,
    })
  })

  it('does not call the backend when the account already exists', async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: { code: 'user_already_exists', message: 'User already registered' } })
    await openAuth('/auth?mode=signup')
    fillSignupForm()
    tick(/I have read and accept/)
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText(/already exists\. log in instead/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('tells people to check their email when the project asks for confirmation', async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null })
    await openAuth('/auth?mode=signup')
    fillSignupForm()
    tick(/I have read and accept/)
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText(/we sent you an email/i)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('can switch between log in and sign up', async () => {
    await openAuth('/auth')
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
    expect(screen.getByRole('heading', { level: 1, name: /create your account/i })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(screen.getByRole('heading', { level: 1, name: /^log in$/i })).toBeTruthy()
  })
})
