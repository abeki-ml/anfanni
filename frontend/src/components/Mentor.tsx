// "Talk to a mentor": shows the mentor's card, then opens a WhatsApp chat with a short summary
// already typed in. This is a normal chat on the learner's own phone (click-to-chat), so it needs
// no WhatsApp Business account. The mentor's number is never in this website's code: the server
// puts it inside the link only when a logged-in learner taps the button.

import { useState } from 'react'
import { MessageCircle, UserRound } from 'lucide-react'
import { Button, ExternalLink, Notice, Skeleton, TextField } from './ui'
import { ApiError, getMentors, requestMentor, type Mentor } from '../lib/api'

type Sent = { link: string; message: string }

export function MentorButton() {
  const [open, setOpen] = useState(false)
  const [mentors, setMentors] = useState<Mentor[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    const next = !open
    setOpen(next)
    if (next && mentors === null) {
      try {
        setMentors(await getMentors())
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Could not load mentors.')
      }
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button variant="secondary" onClick={toggle} aria-expanded={open}>
          <MessageCircle aria-hidden="true" className="h-4 w-4" /> Talk to a mentor
        </Button>
      </div>
      {open && (
        <div className="flex flex-col gap-3">
          {error && <Notice tone="error">{error}</Notice>}
          {!error && mentors === null && <Skeleton className="h-24 w-full" />}
          {mentors && mentors.length === 0 && (
            <Notice>No mentors are available right now. Try the Career Guide, or check back later.</Notice>
          )}
          {mentors?.map((mentor) => <MentorCard key={mentor.id} mentor={mentor} />)}
        </div>
      )}
    </div>
  )
}

function MentorCard({ mentor }: { mentor: Mentor }) {
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)

  async function chat() {
    setBusy(true)
    setError(null)
    try {
      const result = await requestMentor(mentor.id, topic.trim() || null)
      setSent({ link: result.link, message: result.message })
      // Try to open WhatsApp straight away. If the browser blocks the pop-up, the button below still works.
      window.open?.(result.link, '_blank', 'noopener,noreferrer')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-5">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-muted">
          <UserRound aria-hidden="true" className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold">{mentor.name}</p>
          {mentor.title && <p className="text-sm text-muted">{mentor.title}</p>}
          {mentor.areas.length > 0 && <p className="mt-1 text-sm text-muted">Helps with: {mentor.areas.join(', ')}</p>}
          <p className="text-sm text-muted">Available: {mentor.available_hours || 'hours not set yet'}</p>
        </div>
      </div>

      {sent ? (
        <div className="flex flex-col gap-3">
          <Notice tone="success">
            WhatsApp should open with this message ready to send. You can edit it before you press send.
            <p className="mt-2 whitespace-pre-wrap rounded-md bg-ink/5 p-3 text-ink">{sent.message}</p>
          </Notice>
          <div>
            <ExternalLink href={sent.link} variant="primary">
              Open WhatsApp
            </ExternalLink>
          </div>
        </div>
      ) : (
        <>
          <TextField
            label="What would you like to talk about? (optional)"
            value={topic}
            maxLength={300}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="For example: choosing between two tracks"
          />
          {error && <Notice tone="error">{error}</Notice>}
          <div>
            <Button onClick={chat} loading={busy}>
              Chat on WhatsApp
            </Button>
          </div>
        </>
      )}
      <p className="text-sm text-muted">Mentors reply when they are available. Please be respectful. We write a short note about you so you do not start from zero.</p>
    </div>
  )
}
