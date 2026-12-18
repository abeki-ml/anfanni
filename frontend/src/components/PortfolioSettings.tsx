// On the profile page: switch the public portfolio on or off, write a bio (the AI can draft one,
// but nothing is saved until you press Save), and open your portfolio.

import { useState } from 'react'
import { Link } from 'react-router'
import { Sparkles } from 'lucide-react'
import { Button, Card, CheckboxField, Notice, Section, Skeleton, TextAreaField } from './ui'
import { ApiError, draftBio, getMyPortfolio, saveMyPortfolio, type MyPortfolio } from '../lib/api'
import { useLoad } from '../lib/useLoad'

export function PortfolioSettings() {
  const page = useLoad(getMyPortfolio, [])
  return (
    <Section title="Your portfolio" className="mt-10">
      {page.status === 'loading' && <Skeleton className="h-32 w-full" />}
      {page.status === 'error' && <Notice tone="error">{page.message}</Notice>}
      {page.status === 'ready' && <Form initial={page.data} />}
    </Section>
  )
}

function Form({ initial }: { initial: MyPortfolio }) {
  const [bio, setBio] = useState(initial.bio)
  const [isPublic, setIsPublic] = useState(initial.portfolio_public)
  const [busy, setBusy] = useState<'save' | 'draft' | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)

  async function save() {
    setBusy('save')
    setMessage(null)
    try {
      await saveMyPortfolio({ bio: bio.trim() || null, portfolio_public: isPublic })
      setMessage({ tone: 'success', text: isPublic ? 'Saved. Your portfolio is public.' : 'Saved. Your portfolio is private.' })
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Something went wrong.' })
    } finally {
      setBusy(null)
    }
  }

  async function draft() {
    setBusy('draft')
    setMessage(null)
    try {
      setBio((await draftBio()).bio)
      setMessage({ tone: 'success', text: 'Draft ready. Read it, change anything you like, then press Save.' })
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof ApiError ? e.message : 'Something went wrong.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Your portfolio is built from the projects you pass. It shows your name, bio, verified skills and project links. It never shows your email or phone number.
      </p>
      <TextAreaField label="Short bio" value={bio} maxLength={600} rows={4} onChange={(e) => setBio(e.target.value)} hint="Up to 600 characters." />
      <div>
        <Button variant="secondary" size="sm" onClick={draft} loading={busy === 'draft'}>
          <Sparkles aria-hidden="true" className="h-4 w-4" /> Draft my bio with AI
        </Button>
      </div>
      <CheckboxField label="Show my portfolio publicly" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} hint="Anyone with the link can see it. You can switch it off any time." />
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={save} loading={busy === 'save'}>
          Save portfolio settings
        </Button>
        <Link to={`/p/${initial.username}`} className="text-sm font-medium text-brand underline underline-offset-2">
          View my portfolio
        </Link>
      </div>
    </Card>
  )
}
