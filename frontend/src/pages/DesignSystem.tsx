// A "style guide" page: every building block in one place, plus the Phase 0
// backend connection check. Open it at /design. It is for the team and the judges;
// it can be removed or hidden in Phase 9.

import { useEffect, useState } from 'react'
import { Briefcase } from 'lucide-react'
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, PageHeader } from '../components/ui'
import { getHealth } from '../lib/api'

type BackendState =
  | { kind: 'loading' }
  | { kind: 'ok'; status: string }
  | { kind: 'error'; message: string }

const brandColours = [
  { name: 'Emerald (primary)', hex: '#087F5B', className: 'bg-primary' },
  { name: 'Navy', hex: '#102A43', className: 'bg-navy' },
  { name: 'Gold (accent)', hex: '#F4B942', className: 'bg-gold' },
  { name: 'Page background', hex: 'changes with theme', className: 'bg-background ring-1 ring-line' },
]

function BackendCheck() {
  const [backend, setBackend] = useState<BackendState>({ kind: 'loading' })
  // Pressing "Try again" adds 1, which makes the effect below run again.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false // ignore a late answer if the page was closed
    getHealth()
      .then((health) => {
        if (!cancelled) setBackend({ kind: 'ok', status: health.status })
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Something went wrong.'
        if (!cancelled) setBackend({ kind: 'error', message })
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  if (backend.kind === 'loading') return <LoadingState label="Checking the backend…" />
  if (backend.kind === 'error') {
    return (
      <ErrorState
        title="Not connected"
        message={`${backend.message} Start the backend (see the README), then try again.`}
        onRetry={() => {
          setBackend({ kind: 'loading' })
          setAttempt((count) => count + 1)
        }}
      />
    )
  }
  return (
    <Card>
      <p role="status" className="flex items-center gap-3 font-medium text-brand">
        <span aria-hidden="true" className="h-3 w-3 rounded-full bg-primary" />
        Connected. The backend says: <code className="rounded bg-brand/10 px-2 py-0.5">{backend.status}</code>
      </p>
    </Card>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mb-10">
      <h2 className="mb-3 text-xl font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export default function DesignSystem() {
  const [saving, setSaving] = useState(false)

  return (
    <>
      <PageHeader title="Design system" subtitle="Every building block in one place, plus the backend connection check." />

      <Section title="Backend connection">
        <BackendCheck />
      </Section>

      <Section title="Brand colours">
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {brandColours.map((colour) => (
            <li key={colour.name} className="flex flex-col gap-2">
              <div className={`h-16 rounded-xl ${colour.className}`} />
              <span className="text-sm font-medium">{colour.name}</span>
              <span className="text-xs text-muted">{colour.hex}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button size="sm">Small</Button>
          <Button disabled>Disabled</Button>
          <Button
            loading={saving}
            onClick={() => {
              setSaving(true)
              setTimeout(() => setSaving(false), 1500)
            }}
          >
            {saving ? 'Saving…' : 'Click to see loading'}
          </Button>
        </div>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-3">
          <Badge variant="verified">Verified</Badge>
          <Badge variant="closing">Closing soon</Badge>
          <Badge variant="watch">Watch for next round</Badge>
          <Badge variant="phase">Coming in Phase 3</Badge>
          <Badge>Neutral</Badge>
        </div>
      </Section>

      <Section title="Card">
        <Card>
          <h3 className="text-lg font-semibold">A card</h3>
          <p className="mt-1 text-muted">Cards hold one idea each: a lesson, an opportunity, a stat.</p>
        </Card>
      </Section>

      <Section title="Loading, empty and error states">
        <div className="grid gap-4 md:grid-cols-3">
          <LoadingState />
          <EmptyState
            icon={Briefcase}
            title="Nothing here yet"
            message="When there is something to show, it will appear here."
          />
          <ErrorState message="We could not load this. Check your connection and try again." onRetry={() => undefined} />
        </div>
      </Section>
    </>
  )
}
