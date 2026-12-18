// "Find my track": a short form, then a recommendation that shows its working.
// The scoring is plain rules (visible below the result), not a black box.

import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { ArrowRight } from 'lucide-react'
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CheckboxField,
  ErrorState,
  LoadingState,
  Notice,
  PageHeader,
  Section,
  SelectField,
  Table,
  TextAreaField,
} from '../components/ui'
import { ApiError, getOnboarding, postOnboarding, type OnboardingInput, type OnboardingResult, type OnboardingSaved } from '../lib/api'
import { useLoad } from '../lib/useLoad'

const SKILL_OPTIONS = [
  { name: 'Social media', label: 'Social media (posting or selling online)', key: 'social media' },
  { name: 'Spreadsheets', label: 'Spreadsheets (Excel or Google Sheets)', key: 'spreadsheets' },
  { name: 'Python', label: 'Python programming', key: 'python' },
  { name: 'SQL', label: 'SQL (databases)', key: 'sql' },
  { name: 'Maths or statistics', label: 'Maths or statistics', key: 'statistics' },
]
const GOAL_OPTIONS = [
  { value: 'job', label: 'Get a job' },
  { value: 'freelance', label: 'Freelance work' },
  { value: 'remote', label: 'Work remotely' },
  { value: 'business', label: 'Start or grow a business' },
]
const INTEREST_OPTIONS = [
  { value: 'marketing', label: 'Marketing and selling online' },
  { value: 'data', label: 'Working with data and numbers' },
  { value: 'automation', label: 'Automating work with AI' },
  { value: 'ai apps', label: 'Building AI apps and chatbots' },
  { value: 'prediction', label: 'Predicting things with models' },
]
const LEVELS = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Some experience' },
  { value: 'advanced', label: 'Advanced' },
]
const DEVICES = [
  { value: 'phone_only', label: 'Phone only' },
  { value: 'laptop_sometimes', label: 'Laptop sometimes' },
  { value: 'laptop_daily', label: 'Laptop most days' },
]

export default function Onboarding() {
  const saved = useLoad(getOnboarding, [])
  if (saved.status === 'loading') return <LoadingState label="Loading…" />
  if (saved.status === 'error') {
    return saved.status_code === 404 ? (
      <ErrorState title="Your profile is not saved yet" message="Finish creating your profile first, then come back here." onRetry={saved.retry} />
    ) : (
      <ErrorState message={saved.message} onRetry={saved.retry} />
    )
  }
  return <OnboardingForm saved={saved.data} />
}

function OnboardingForm({ saved }: { saved: OnboardingSaved }) {
  // Start from the last answers, so doing this again is quick.
  const [skills, setSkills] = useState<Record<string, string>>(() =>
    Object.fromEntries(SKILL_OPTIONS.filter((o) => saved.skills.some((s) => s.name === o.key)).map((o) => [o.name, saved.skills.find((s) => s.name === o.key)?.level ?? 'beginner'])),
  )
  const [goals, setGoals] = useState<string[]>(saved.goals)
  const [interests, setInterests] = useState<string[]>(saved.interests)
  const [device, setDevice] = useState(saved.device_access ?? '')
  const [freeText, setFreeText] = useState(saved.free_text ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deviceError, setDeviceError] = useState<string | undefined>()
  const [result, setResult] = useState<OnboardingResult | null>(null)

  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  async function submit(chosenTrack?: string) {
    setBusy(true)
    setError(null)
    const input: OnboardingInput = {
      skills: Object.entries(skills).map(([name, level]) => ({ name, level: level as 'beginner' | 'intermediate' | 'advanced' })),
      goals,
      interests,
      device_access: device,
      free_text: freeText.trim() || null,
      chosen_track: chosenTrack,
    }
    try {
      setResult(await postOnboarding(input))
      window.scrollTo?.(0, 0)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!device) {
      setDeviceError('Choose the device you use most.')
      return
    }
    setDeviceError(undefined)
    void submit()
  }

  if (result) return <Result result={result} busy={busy} error={error} onChoose={(slug) => void submit(slug)} onEdit={() => setResult(null)} />

  return (
    <>
      <PageHeader title="Find your track" subtitle="Tell us what you already know and what you want. It takes about two minutes. You can change your answers any time." />
      <form onSubmit={onSubmit} noValidate className="flex max-w-2xl flex-col gap-10">
        <fieldset className="flex flex-col gap-3">
          <legend className="text-xl font-semibold">What can you already do?</legend>
          <p className="text-sm text-muted">Tick anything you have tried, even a little.</p>
          {SKILL_OPTIONS.map((option) => (
            <div key={option.name} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <CheckboxField
                label={option.label}
                checked={option.name in skills}
                onChange={(e) =>
                  setSkills((current) => {
                    const next = { ...current }
                    if (e.target.checked) next[option.name] = 'beginner'
                    else delete next[option.name]
                    return next
                  })
                }
              />
              {option.name in skills && (
                <div className="pl-8 sm:w-48 sm:pl-0">
                  <SelectField
                    label={`Your level in ${option.label}`}
                    value={skills[option.name]}
                    onChange={(e) => setSkills((current) => ({ ...current, [option.name]: e.target.value }))}
                  >
                    {LEVELS.map((level) => (
                      <option key={level.value} value={level.value}>
                        {level.label}
                      </option>
                    ))}
                  </SelectField>
                </div>
              )}
            </div>
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="text-xl font-semibold">What do you want?</legend>
          {GOAL_OPTIONS.map((goal) => (
            <CheckboxField key={goal.value} label={goal.label} checked={goals.includes(goal.value)} onChange={() => setGoals((g) => toggle(g, goal.value))} />
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="text-xl font-semibold">What interests you?</legend>
          {INTEREST_OPTIONS.map((interest) => (
            <CheckboxField key={interest.value} label={interest.label} checked={interests.includes(interest.value)} onChange={() => setInterests((i) => toggle(i, interest.value))} />
          ))}
        </fieldset>

        <SelectField label="What device do you use most?" value={device} error={deviceError} onChange={(e) => setDevice(e.target.value)} required>
          <option value="">Choose one</option>
          {DEVICES.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </SelectField>

        <TextAreaField
          label="Anything else? (optional)"
          hint={
            saved.ai_available
              ? 'Write in your own words what you know and what you want. The AI reads it and fills in anything you missed. Do not include phone numbers.'
              : 'Write in your own words what you know and what you want. Do not include phone numbers.'
          }
          value={freeText}
          maxLength={1500}
          onChange={(e) => setFreeText(e.target.value)}
          placeholder="For example: I finished OND in Business Administration, I use Excel a little, and I want remote work."
        />

        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <Button type="submit" loading={busy}>
            Find my track
          </Button>
        </div>
      </form>
    </>
  )
}

function Result({
  result,
  busy,
  error,
  onChoose,
  onEdit,
}: {
  result: OnboardingResult
  busy: boolean
  error: string | null
  onChoose: (slug: string) => void
  onEdit: () => void
}) {
  return (
    <>
      <PageHeader
        title={result.recommended ? `We suggest ${result.recommended.title}` : 'Two tracks tie for you'}
        subtitle={result.recommended ? undefined : 'They scored the same on your answers. Pick the one you like more. You can change it later.'}
      />
      <div className="flex max-w-3xl flex-col gap-10">
        {result.needs_choice && (
          <div className="grid gap-4 sm:grid-cols-2">
            {result.tied.map((track) => (
              <Card key={track.slug} className="flex flex-col items-start gap-3">
                <h2 className="text-xl font-semibold">{track.title}</h2>
                <ul className="list-disc pl-5 text-sm text-muted">
                  {track.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
                <Button onClick={() => onChoose(track.slug)} loading={busy}>
                  Choose {track.title}
                </Button>
              </Card>
            ))}
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}

        {result.recommended && (
          <Card className="flex flex-col items-start gap-4">
            <Badge variant="success">Recommended for you</Badge>
            <p className="text-base">{result.explanation}</p>
            <div className="flex flex-wrap gap-2">
              {result.start_lesson && (
                <ButtonLink to={`/lessons/${result.start_lesson.id}`}>
                  Start with “{result.start_lesson.title}” <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </ButtonLink>
              )}
              <ButtonLink to={`/tracks/${result.recommended.slug}`} variant="secondary">
                See the track
              </ButtonLink>
            </div>
          </Card>
        )}

        <Section title="Why this track?">
          <p className="-mt-2 text-sm text-muted">
            This is not a black box. Each track earns points from your answers using fixed rules, and the highest score wins.
            {result.ai_used && ' The AI helped read your own words; the points come only from the rules.'}
          </p>
          <Table>
            <thead>
              <tr>
                <th>Track</th>
                <th className="w-20">Score</th>
                <th>Why</th>
              </tr>
            </thead>
            <tbody>
              {result.breakdown.map((track) => (
                <tr key={track.slug}>
                  <td className="font-medium">{track.title}</td>
                  <td>{track.score}</td>
                  <td>
                    <ul className="flex flex-col gap-0.5 text-muted">
                      {track.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>

        <div className="flex flex-wrap gap-4 text-sm">
          <button type="button" onClick={onEdit} className="font-medium text-brand underline underline-offset-2">
            Change my answers
          </button>
          <Link to="/guide" className="font-medium text-brand underline underline-offset-2">
            Ask the Career Guide
          </Link>
        </div>
      </div>
    </>
  )
}
