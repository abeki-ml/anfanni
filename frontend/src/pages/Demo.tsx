// /demo: the link a judge opens. No sign-up. It starts a fresh, private copy of the demo learner and goes to the dashboard,
// or, if this browser already has a live demo copy, continues that one.

import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Button, ErrorState, LoadingState, Notice, PageHeader } from '../components/ui'
import { useAuth } from '../lib/authContext'
import { beginDemo } from '../lib/demo'

export default function Demo() {
  const { loading, session, isDemo, signOut } = useAuth()
  const navigate = useNavigate()
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const started = useRef(-1)

  useEffect(() => {
    if (loading) return
    if (session && isDemo) return void navigate('/dashboard', { replace: true }) // this browser's copy is still alive: continue it
    if (session) return // a real account is logged in: ask before doing anything (below)
    if (started.current === attempt) return
    started.current = attempt
    beginDemo()
      .then(() => navigate('/dashboard', { replace: true }))
      .catch((error: unknown) => setProblem(error instanceof Error ? error.message : 'The demo could not start.'))
  }, [loading, session, isDemo, attempt, navigate])

  usePageTitleOnce()
  if (session && !isDemo && !loading) {
    return (
      <>
        <PageHeader title="Try the demo" subtitle="You are logged in with your own account." />
        <Notice>The demo is a separate practice account. To try it you need to log out of your own account first (you can log back in afterwards).</Notice>
        <Button className="mt-4" onClick={() => void signOut().then(() => setAttempt((n) => n + 1))}>Log out and try the demo</Button>
      </>
    )
  }
  if (problem) {
    return (
      <ErrorState
        title="The demo could not start"
        message={problem}
        onRetry={() => {
          setProblem(null)
          setAttempt((n) => n + 1)
        }}
      />
    )
  }
  return <LoadingState label="Setting up your demo account… the first visit of the day can take up to a minute while the server wakes up." />
}

function usePageTitleOnce() {
  useEffect(() => {
    document.title = 'Try the demo | Àǹfààní'
  }, [])
}
