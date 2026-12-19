// Your profile and settings, including the two WhatsApp opt-in boxes (change them any time).
// If someone signed up but their details never saved, this page lets them finish.

import { useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router'
import { Button, Card, CheckboxField, ErrorState, LoadingState, Notice, PageHeader } from '../components/ui'
import { PortfolioSettings } from '../components/PortfolioSettings'
import { ProfileFields } from '../components/ProfileFields'
import { saveMe, type Profile as ProfileData } from '../lib/api'
import { useAuth } from '../lib/authContext'
import {
  emptyProfileForm,
  toProfileInput,
  validateProfileForm,
  type FormErrors,
  type ProfileFormValues,
} from '../lib/forms'

function valuesFrom(profile: ProfileData | null, fallbackName: string): ProfileFormValues {
  if (!profile) return { ...emptyProfileForm, full_name: fallbackName }
  return {
    full_name: profile.full_name,
    whatsapp_number: profile.whatsapp_number ?? '',
    whatsapp_opt_in: profile.whatsapp_opt_in,
    event_alerts_opt_in: profile.event_alerts_opt_in,
    lga: profile.lga ?? '',
    age_range: profile.age_range ?? '',
    education_level: profile.education_level ?? '',
  }
}

function ProfileForm({ profile, fallbackName, email }: { profile: ProfileData | null; fallbackName: string; email: string }) {
  const { setProfile } = useAuth()
  const isNew = profile === null // true when they signed up but never saved their details

  const [values, setValues] = useState(() => valuesFrom(profile, fallbackName))
  const [consent, setConsent] = useState(false)
  const [errors, setErrors] = useState<FormErrors<ProfileFormValues>>({})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const found = validateProfileForm(values)
    if (isNew && !consent) found.privacy_consent = 'You need to accept the privacy notice to continue.'
    setErrors(found)
    setMessage(null)
    if (Object.values(found).some(Boolean)) return

    setSaving(true)
    try {
      setProfile(await saveMe(toProfileInput(values, isNew ? consent : false)))
      setMessage({ kind: 'ok', text: 'Saved. Your changes take effect straight away.' })
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Something went wrong.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <p className="text-muted">
          Email: <span className="font-medium text-ink">{email}</span>
        </p>
        <ProfileFields values={values} errors={errors} onChange={(patch) => setValues((current) => ({ ...current, ...patch }))} />

        {isNew && (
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
        )}

        {message && (
          <p
            role={message.kind === 'error' ? 'alert' : 'status'}
            className={message.kind === 'error' ? 'font-medium text-red-700 dark:text-red-300' : 'font-medium text-brand'}
          >
            {message.text}
          </p>
        )}

        <Button type="submit" loading={saving}>
          {isNew ? 'Save my details' : 'Save changes'}
        </Button>
      </form>
    </Card>
  )
}

export default function Profile() {
  const { profile, profileStatus, session, reloadProfile, signOut, isDemo } = useAuth()
  const location = useLocation()
  const notice = (location.state as { notice?: string } | null)?.notice
  const email = profile?.email || session?.user.email || ''
  const fallbackName = (session?.user.user_metadata?.full_name as string | undefined) ?? ''

  return (
    <>
      <PageHeader title="Your profile" subtitle="Your details and your WhatsApp alert settings." />

      {notice && (
        <Notice tone="info" className="mb-6">
          {notice}
        </Notice>
      )}

      {(profileStatus === 'loading' || profileStatus === 'none') && <LoadingState label="Loading your profile…" />}

      {profileStatus === 'error' && (
        <ErrorState message="We could not load your profile. Check your connection and that the backend is running." onRetry={reloadProfile} />
      )}

      {profileStatus === 'missing' && (
        <>
          <p className="mb-4 text-base">You are logged in, but your details are not saved yet. Please finish them here.</p>
          <ProfileForm profile={null} fallbackName={fallbackName} email={email} />
        </>
      )}

      {profileStatus === 'ready' && profile?.is_demo && (
        <Notice className="mb-6">This is a demo account. It does not keep a phone number or send WhatsApp alerts, and it is deleted after 24 hours.</Notice>
      )}
      {profileStatus === 'ready' && profile && <ProfileForm profile={profile} fallbackName="" email={email} />}
      {profileStatus === 'ready' && profile && <PortfolioSettings />}

      <div className="mt-6">
        <Button variant="secondary" onClick={() => void signOut()}>
          {isDemo ? 'End the demo' : 'Log out'}
        </Button>
      </div>
    </>
  )
}
