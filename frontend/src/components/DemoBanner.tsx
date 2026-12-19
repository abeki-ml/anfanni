// The strip shown at the top of EVERY page while someone is using a demo account (Phase 16).

import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { FlaskConical } from 'lucide-react'
import { Button } from './ui'
import { useAuth } from '../lib/authContext'
import { beginDemo, finishDemo } from '../lib/demo'

export function DemoBanner() {
  const { isDemo } = useAuth()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!isDemo) return null

  async function restart() {
    setBusy(true)
    setProblem(null)
    try {
      await beginDemo(true) // a brand-new copy; the old one is deleted
      navigate('/dashboard')
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not restart the demo.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div role="region" aria-label="Demo account" className="border-b border-gold bg-gold/15 px-4 py-2 text-sm print:hidden">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2">
        <FlaskConical aria-hidden="true" className="h-4 w-4 shrink-0" />
        <p className="min-w-0 flex-1">
          You&rsquo;re viewing a demo account.{' '}
          <Link
            to="/auth?mode=signup"
            onClick={() => void finishDemo()}
            className="font-semibold underline underline-offset-2"
          >
            Create your own free account.
          </Link>
          {problem && <span className="ml-2 text-red-700 dark:text-red-300">{problem}</span>}
        </p>
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void restart()}>
          Restart demo
        </Button>
      </div>
    </div>
  )
}
