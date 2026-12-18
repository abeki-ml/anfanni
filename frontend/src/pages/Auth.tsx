// Log in or create an account.
//
// Sign-up has two steps behind one button:
//   1. Supabase creates the login (email + password).
//   2. Our backend saves the profile (name, WhatsApp number and opt-ins, ...).

import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Badge, Button, Card, CheckboxField, PageHeader, TextField } from '../components/ui'
import { ProfileFields } from '../components/ProfileFields'
import { saveMe } from '../lib/api'
import { useAuth } from '../lib/authContext'
import {
  emptyProfileForm,
  friendlyAuthError,
  safeNext,
  toProfileInput,
  validateEmail,
  validatePassword,
  validateProfileForm,
  type FormErrors,
  type ProfileFormValues,
} from '../lib/forms'
import { SUPABASE_NOT_SET_UP, supabase } from '../lib/supabase'

type Mode = 'login' | 'signup'
type SignupErrors = FormErrors<ProfileFormValues> & { email?: string; password?: string }

export default function Auth() {
  const [params, setParams] = useSearchParams()
  const mode: Mode = params.get('mode') === 'signup' ? 'signup' : 'login'
  const next = safeNext(params.get('next'))
  const navigate = useNavigate()
  const { session, setProfile } = useAuth()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [profile, setProfileValues] = useState<ProfileFormValues>(emptyProfileForm)
  const [consent, setConsent] = useState(false)
  const [errors, setErrors] = useState<SignupErrors & { privacy_consent?: string }>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Already logged in? Go on to the app. (Not while we are still saving a brand-new profile.)
  if (session && !submitting) return <Navigate to={next ?? '/dashboard'} replace />

  function switchMode(newMode: Mode) {
    const updated = new URLSearchParams(params)
    updated.set('mode', newMode)
    setParams(updated, { replace: true })
    setErrors({})
    setFormError(null)
    setNotice(null)
  }

  async function onLogin(event: FormEvent) {
    event.preventDefault()
    const found = { email: validateEmail(email), password: password ? undefined : 'Enter your password.' }
    setErrors(found)
    setFormError(null)
    if (found.email || found.password) return
    if (!supabase) return setFormError(SUPABASE_NOT_SET_UP)

    setSubmitting(true)
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (error) {
      setFormError(friendlyAuthError(error))
      setSubmitting(false)
      return
    }
    setSubmitting(false)
    navigate(next ?? '/dashboard', { replace: true })
  }

  async function onSignup(event: FormEvent) {
    event.preventDefault()
    const found: SignupErrors & { privacy_consent?: string } = {
      ...validateProfileForm(profile),
      email: validateEmail(email),
      password: validatePassword(password),
      privacy_consent: consent ? undefined : 'You need to accept the privacy notice to create an account.',
    }
    setErrors(found)
    setFormError(null)
    if (Object.values(found).some(Boolean)) return
    if (!supabase) return setFormError(SUPABASE_NOT_SET_UP)

    setSubmitting(true)
    // Step 1: the login.
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: { data: { full_name: profile.full_name.trim() } },
    })
    if (error) {
      setFormError(friendlyAuthError(error))
      setSubmitting(false)
      return
    }
    if (!data.session) {
      // The project asks people to confirm their email first, so there is no login yet.
      setNotice('Almost done! We sent you an email. Open it to confirm your address, then log in.')
      setSubmitting(false)
      return
    }

    // Step 2: the profile.
    try {
      setProfile(await saveMe(toProfileInput(profile, true)))
      navigate(next ?? '/dashboard', { replace: true })
    } catch {
      // The account exists but the profile did not save. The profile page lets them finish.
      navigate('/profile', {
        replace: true,
        state: { notice: 'Your account was created, but we could not save your details. Please save them here.' },
      })
    }
    setSubmitting(false)
  }

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader
        title={mode === 'login' ? 'Log in' : 'Create your account'}
        subtitle={mode === 'login' ? 'Welcome back.' : 'It is free. It takes about two minutes.'}
      />

      {!supabase && (
        <div className="mb-4">
          <Badge variant="closing">Setup needed</Badge>
          <p role="alert" className="mt-2 text-muted">
            {SUPABASE_NOT_SET_UP}
          </p>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-ink/10 p-1" role="group" aria-label="Log in or sign up">
        {(['login', 'signup'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => switchMode(value)}
            className={`min-h-11 rounded-lg font-semibold transition ${
              mode === value ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            {value === 'login' ? 'Log in' : 'Sign up'}
          </button>
        ))}
      </div>

      <Card>
        {notice ? (
          <p role="status" className="text-lg">
            {notice}
          </p>
        ) : (
          <form onSubmit={mode === 'login' ? onLogin : onSignup} noValidate className="flex flex-col gap-4">
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              error={errors.email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <TextField
              label="Password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              hint={mode === 'signup' ? 'At least 8 characters.' : undefined}
              value={password}
              error={errors.password}
              onChange={(e) => setPassword(e.target.value)}
            />

            {mode === 'signup' && (
              <>
                <ProfileFields
                  values={profile}
                  errors={errors}
                  onChange={(patch) => setProfileValues((current) => ({ ...current, ...patch }))}
                />
                <CheckboxField
                  label={
                    <>
                      I have read and accept the{' '}
                      <Link to="/privacy" target="_blank" className="font-semibold text-brand underline">
                        privacy notice
                      </Link>
                      .
                    </>
                  }
                  checked={consent}
                  error={errors.privacy_consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
              </>
            )}

            {formError && (
              <p role="alert" className="font-medium text-red-700 dark:text-red-300">
                {formError}
              </p>
            )}

            <Button type="submit" loading={submitting}>
              {mode === 'login' ? 'Log in' : 'Create account'}
            </Button>
          </form>
        )}
      </Card>
    </div>
  )
}
