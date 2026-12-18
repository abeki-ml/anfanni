import { useEffect, useState } from 'react'
import { getHealth } from './lib/api'

// Phase 0 test page. Phase 1 replaces this with the real layout and routes.

type BackendState =
  | { kind: 'loading' }
  | { kind: 'ok'; status: string }
  | { kind: 'error'; message: string }

const brandColours = [
  { name: 'Emerald (primary)', hex: '#087F5B', className: 'bg-primary' },
  { name: 'Navy', hex: '#102A43', className: 'bg-navy' },
  { name: 'Gold (accent)', hex: '#F4B942', className: 'bg-gold' },
  { name: 'Background', hex: '#F8FAFC', className: 'bg-background border border-navy/15' },
]

function App() {
  const [backend, setBackend] = useState<BackendState>({ kind: 'loading' })
  // Counts how many times we have asked. Pressing "Try again" adds 1,
  // which makes the effect below run again.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    // If the page closes before the server answers, ignore the late answer.
    let cancelled = false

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

  function tryAgain() {
    setBackend({ kind: 'loading' })
    setAttempt((count) => count + 1)
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-3">
        <span className="w-fit rounded-full bg-gold/25 px-3 py-1 text-sm font-semibold text-navy">
          Phase 0 · Setup check
        </span>
        <h1 className="text-4xl font-bold tracking-tight text-primary">Àǹfààní</h1>
        <p className="text-lg text-navy/80">
          Find verified opportunities, learn in-demand digital skills and build a portfolio that
          proves your work. Made for young people in Kwara State.
        </p>
      </header>

      <section
        aria-labelledby="backend-heading"
        className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-navy/10"
      >
        <h2 id="backend-heading" className="text-xl font-semibold">
          Backend connection
        </h2>

        <div className="mt-4" role="status" aria-live="polite">
          {backend.kind === 'loading' && (
            <p className="flex items-center gap-3 text-navy/70">
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent"
              />
              Checking the backend…
            </p>
          )}

          {backend.kind === 'ok' && (
            <p className="flex items-center gap-3 font-medium text-primary">
              <span aria-hidden="true" className="h-3 w-3 rounded-full bg-primary" />
              Connected. The backend says: <code className="rounded bg-primary/10 px-2 py-0.5">{backend.status}</code>
            </p>
          )}

          {backend.kind === 'error' && (
            <div className="flex flex-col gap-3">
              <p className="flex items-center gap-3 font-medium text-red-700">
                <span aria-hidden="true" className="h-3 w-3 rounded-full bg-red-600" />
                Not connected. {backend.message}
              </p>
              <p className="text-sm text-navy/70">
                Start the backend (see the README), then press the button below.
              </p>
              <button
                type="button"
                onClick={tryAgain}
                className="w-fit rounded-xl bg-primary px-4 py-2 font-semibold text-white transition hover:bg-primary/90"
              >
                Try again
              </button>
            </div>
          )}
        </div>
      </section>

      <section
        aria-labelledby="colours-heading"
        className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-navy/10"
      >
        <h2 id="colours-heading" className="text-xl font-semibold">
          Brand colours
        </h2>
        <p className="mt-1 text-sm text-navy/70">
          If you can see four colour blocks below, Tailwind is working.
        </p>
        <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {brandColours.map((colour) => (
            <li key={colour.hex} className="flex flex-col gap-2">
              <div className={`h-16 rounded-xl ${colour.className}`} />
              <span className="text-sm font-medium">{colour.name}</span>
              <span className="text-xs text-navy/60">{colour.hex}</span>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}

export default App
