// A page that showed a remembered answer must not go back to "Loading…" when everything is forgotten (found by the browser tests:
// pressing "Start learning" on a track page opened from the Learn page left the page on "Loading track…" for ever).

import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { forgetEverything, remember, cacheKeyFor, useLoad } from './lib/useLoad'

function Probe({ onLoad }: { onLoad: () => Promise<string> }) {
  const page = useLoad(onLoad, ['x'], { cache: 'probe' })
  return <p>{page.status === 'ready' ? `ready: ${page.data}` : page.status}</p>
}

afterEach(() => {
  cleanup()
  forgetEverything()
})

describe('useLoad', () => {
  it('keeps showing a remembered answer after everything is forgotten (a save happened)', async () => {
    let asked = 0
    remember(cacheKeyFor('probe', ['x']), 'from memory')
    render(<Probe onLoad={async () => (asked++, 'from server')} />)
    expect(screen.getByText('ready: from memory')).toBeTruthy()
    act(() => forgetEverything())
    await new Promise((done) => setTimeout(done, 50))
    expect(screen.getByText('ready: from memory')).toBeTruthy() // not "loading"
    expect(asked).toBe(0) // the answer was still fresh, so the server was never asked
  })

  it('still loads normally when nothing is remembered', async () => {
    render(<Probe onLoad={async () => 'from server'} />)
    expect(screen.getByText('loading')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('ready: from server')).toBeTruthy())
  })
})
