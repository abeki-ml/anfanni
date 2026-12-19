// Admin: upload, replace, remove or re-fetch the official flyer of one item (Phase 17).
// Images only (jpg, png, webp), at most 5 MB. The server checks again and makes its own file names.

import { useRef, useState } from 'react'
import { Button, Notice } from './ui'
import { FlyerPlaceholder } from './Flyer'
import { flyerProblem } from '../lib/flyers'
import { adminFetchFlyer, adminRemoveFlyer, adminUploadFlyer, type AdminOpportunity } from '../lib/api'

export function FlyerAdmin({ item }: { item: AdminOpportunity }) {
  const [current, setCurrent] = useState({ thumb: item.image_thumb_url, credit: item.image_credit, via: item.image_via })
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const input = useRef<HTMLInputElement>(null)

  async function run(label: string, action: () => Promise<AdminOpportunity>, done: string) {
    setBusy(label)
    setMessage(null)
    try {
      const next = await action()
      setCurrent({ thumb: next.image_thumb_url, credit: next.image_credit, via: next.image_via })
      setMessage({ tone: 'success', text: done })
    } catch (error) {
      setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'Something went wrong.' })
    } finally {
      setBusy(null)
      if (input.current) input.current.value = ''
    }
  }

  function chosen(file: File | undefined) {
    if (!file) return
    const problem = flyerProblem(file)
    if (problem) return setMessage({ tone: 'error', text: problem })
    void run('upload', () => adminUploadFlyer(item.id, file), 'Flyer saved.')
  }

  return (
    <section aria-labelledby="flyer-heading" className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <h3 id="flyer-heading" className="text-base font-semibold">Flyer</h3>
      <div className="flex flex-wrap items-start gap-4">
        <div className="aspect-[16/9] w-56 overflow-hidden rounded-md border border-line">
          {current.thumb ? <img src={current.thumb} alt={`${item.title} flyer`} className="h-full w-full object-contain" /> : <FlyerPlaceholder kind={item.type} />}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-sm text-muted">{current.thumb ? `Image: ${current.credit ?? 'unknown source'}${current.via ? ` (${current.via})` : ''}` : 'No flyer yet: learners see a placeholder.'} Never use a picture you do not have the right to show: prefer the organiser&rsquo;s own flyer.</p>
          <div className="flex flex-wrap gap-2">
            <input ref={input} id={`flyer-${item.id}`} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => chosen(e.target.files?.[0])} />
            <label htmlFor={`flyer-${item.id}`} className="inline-flex min-h-9 cursor-pointer items-center rounded-lg bg-surface px-3 text-sm font-semibold ring-1 ring-line hover:bg-ink/5">
              {busy === 'upload' ? 'Uploading…' : current.thumb ? 'Replace the flyer' : 'Upload a flyer'}
            </label>
            <Button size="sm" variant="secondary" loading={busy === 'fetch'} disabled={!item.source_url} onClick={() => void run('fetch', () => adminFetchFlyer(item.id), 'Flyer fetched from the official page.')}>
              Fetch from the official page
            </Button>
            {current.thumb && (
              <Button size="sm" variant="danger" loading={busy === 'remove'} onClick={() => void run('remove', () => adminRemoveFlyer(item.id), 'Flyer removed.')}>
                Remove
              </Button>
            )}
          </div>
          <p className="text-xs text-muted">jpg, png or webp, up to 5 MB.</p>
        </div>
      </div>
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
    </section>
  )
}
