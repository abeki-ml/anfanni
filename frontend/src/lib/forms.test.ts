import { describe, expect, it } from 'vitest'
import {
  emptyProfileForm,
  friendlyAuthError,
  isValidWhatsApp,
  normalizeWhatsApp,
  safeNext,
  toProfileInput,
  validateEmail,
  validatePassword,
  validateProfileForm,
} from './forms'

describe('normalizeWhatsApp', () => {
  it.each([
    ['08012345678', '+2348012345678'],
    ['0801 234 5678', '+2348012345678'],
    ['0801-234-5678', '+2348012345678'],
    ['2348012345678', '+2348012345678'],
    ['002348012345678', '+2348012345678'],
    ['+2348012345678', '+2348012345678'],
    ['+234 801 234 5678', '+2348012345678'],
    ['', ''],
    ['   ', ''],
  ])('%j becomes %j', (typed, expected) => {
    expect(normalizeWhatsApp(typed)).toBe(expected)
  })

  it('leaves numbers it cannot understand, so validation can explain the problem', () => {
    expect(isValidWhatsApp(normalizeWhatsApp('12345'))).toBe(false)
    expect(isValidWhatsApp(normalizeWhatsApp('abc'))).toBe(false)
    expect(isValidWhatsApp(normalizeWhatsApp('+2348012345678'))).toBe(true)
  })
})

describe('validateProfileForm', () => {
  const good = { ...emptyProfileForm, full_name: 'Aisha Bello', age_range: '18-24', education_level: 'ond' }

  it('accepts a minimal valid form (WhatsApp number and LGA are optional)', () => {
    expect(validateProfileForm(good)).toEqual({})
  })

  it('asks for the required fields', () => {
    const errors = validateProfileForm(emptyProfileForm)
    expect(Object.keys(errors).sort()).toEqual(['age_range', 'education_level', 'full_name'])
  })

  it('needs a number when WhatsApp alerts are ticked', () => {
    const errors = validateProfileForm({ ...good, whatsapp_opt_in: true })
    expect(errors.whatsapp_number).toMatch(/add your whatsapp number/i)
  })

  it('rejects a badly typed number', () => {
    expect(validateProfileForm({ ...good, whatsapp_number: '0801' }).whatsapp_number).toBeTruthy()
  })

  it('accepts a local Nigerian number', () => {
    expect(validateProfileForm({ ...good, whatsapp_number: '08012345678', whatsapp_opt_in: true })).toEqual({})
  })
})

describe('toProfileInput', () => {
  const filled = {
    ...emptyProfileForm,
    full_name: '  Aisha Bello ',
    whatsapp_number: '08012345678',
    whatsapp_opt_in: true,
    event_alerts_opt_in: true,
    age_range: '18-24',
    education_level: 'ond',
  }

  it('cleans the values into what the backend expects', () => {
    expect(toProfileInput(filled, true)).toEqual({
      full_name: 'Aisha Bello',
      whatsapp_number: '+2348012345678',
      whatsapp_opt_in: true,
      event_alerts_opt_in: true,
      lga: null,
      age_range: '18-24',
      education_level: 'ond',
      privacy_consent: true,
    })
  })

  it('never sends event alerts without WhatsApp alerts', () => {
    expect(toProfileInput({ ...filled, whatsapp_opt_in: false }, false).event_alerts_opt_in).toBe(false)
  })

  it('sends null for an empty number', () => {
    expect(toProfileInput({ ...filled, whatsapp_number: '', whatsapp_opt_in: false }, false).whatsapp_number).toBeNull()
  })
})

describe('sign-up fields', () => {
  it('checks the email shape', () => {
    expect(validateEmail('aisha@example.com')).toBeUndefined()
    expect(validateEmail(' aisha@example.com ')).toBeUndefined()
    expect(validateEmail('aisha@')).toBeTruthy()
    expect(validateEmail('')).toBeTruthy()
  })

  it('wants at least 8 characters for a password', () => {
    expect(validatePassword('1234567')).toBeTruthy()
    expect(validatePassword('12345678')).toBeUndefined()
  })
})

describe('friendlyAuthError', () => {
  it('speaks plain English', () => {
    expect(friendlyAuthError({ code: 'invalid_credentials' })).toBe('Wrong email or password.')
    expect(friendlyAuthError({ message: 'Invalid login credentials' })).toBe('Wrong email or password.')
    expect(friendlyAuthError({ code: 'user_already_exists' })).toMatch(/already exists/i)
    expect(friendlyAuthError({ code: 'over_email_send_rate_limit' })).toMatch(/too many/i)
    expect(friendlyAuthError({ message: 'Failed to fetch' })).toMatch(/could not reach/i)
    expect(friendlyAuthError({ message: 'boom' })).toMatch(/something went wrong/i)
  })
})

describe('safeNext (stops "log in then get sent to a fake website" tricks)', () => {
  it('allows paths on our own site', () => {
    expect(safeNext('/profile')).toBe('/profile')
    expect(safeNext('/lessons/abc?x=1')).toBe('/lessons/abc?x=1')
  })

  it.each([null, '', 'profile', 'https://evil.example.com', '//evil.example.com', '/\\evil.example.com', 'javascript:alert(1)'])(
    'rejects %j',
    (value) => {
      expect(safeNext(value)).toBeNull()
    },
  )
})
