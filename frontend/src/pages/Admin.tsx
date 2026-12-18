// The admin area. Phase 2 only builds the DOOR: the server decides who may enter.
// The admin tools themselves arrive in Phase 7.

import { useEffect, useState } from 'react'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge, ButtonLink, Card, EmptyState, ErrorState, LoadingState, PageHeader } from '../components/ui'
import { checkAdmin } from '../lib/api'

type State = { kind: 'loading' } | { kind: 'allowed' } | { kind: 'denied' } | { kind: 'error'; message: string }

export default function Admin() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    checkAdmin()
      .then((allowed) => {
        if (!cancelled) setState({ kind: allowed ? 'allowed' : 'denied' })
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Something went wrong.'
        if (!cancelled) setState({ kind: 'error', message })
      })
    return () => {
      cancelled = true
    }
  }, [attempt])

  return (
    <>
      <PageHeader title="Admin" />
      {state.kind === 'loading' && <LoadingState label="Checking your access…" />}
      {state.kind === 'error' && (
        <ErrorState
          message={state.message}
          onRetry={() => {
            setState({ kind: 'loading' })
            setAttempt((count) => count + 1)
          }}
        />
      )}
      {state.kind === 'denied' && (
        <EmptyState
          icon={ShieldAlert}
          title="Not allowed"
          message="This area is only for the Àǹfààní admin."
          action={<ButtonLink to="/dashboard">Back to the dashboard</ButtonLink>}
        />
      )}
      {state.kind === 'allowed' && (
        <Card className="flex flex-col items-start gap-4">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand/10 text-brand">
            <ShieldCheck aria-hidden="true" className="h-6 w-6" />
          </span>
          <Badge variant="phase">Coming in Phase 7</Badge>
          <p className="max-w-2xl text-lg">
            You are signed in as an admin. Verifying opportunities, managing mentors and the impact stats are built in Phase 7
            and Phase 9.
          </p>
        </Card>
      )}
    </>
  )
}
