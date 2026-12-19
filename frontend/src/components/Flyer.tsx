// The official flyer of an opportunity or event (Phase 17), or a clean placeholder when there is none.
//   * cards: the small picture, loaded lazily, inside a box with a FIXED shape so the page never jumps while pictures arrive;
//   * detail page: the large picture; press it to enlarge;
//   * no picture, a picture that fails to load, or low-data mode: a placeholder in the brand colours with an icon for the kind of item.
// Every picture has alt text (the title + "flyer") and says whose image it is. We never draw pictures with AI.

import { useEffect, useRef, useState } from 'react'
import { Briefcase, CalendarDays, GraduationCap, Landmark, Maximize2, Trophy, Users, X, type LucideIcon } from 'lucide-react'
import type { OpportunityCard } from '../lib/api'
import { useTextOnly } from '../lib/textOnly'

type Kind = OpportunityCard['type'] | 'community'

const ICONS: Record<Kind, [LucideIcon, string]> = {
  event: [CalendarDays, 'Event'],
  internship: [Briefcase, 'Internship'],
  job: [Briefcase, 'Job'],
  grant: [GraduationCap, 'Scholarship or grant'],
  fellowship: [GraduationCap, 'Fellowship'],
  training: [Landmark, 'Programme'],
  government_programme: [Landmark, 'Programme'],
  competition: [Trophy, 'Competition'],
  community: [Users, 'Community'],
}

function kindIcon(kind: Kind): [LucideIcon, string] {
  return ICONS[kind] ?? ICONS.training
}

export function FlyerPlaceholder({ kind, className = '' }: { kind: Kind; className?: string }) {
  const [Icon, label] = kindIcon(kind)
  return (
    <div data-testid="flyer-placeholder" className={`flex h-full w-full flex-col items-center justify-center gap-1.5 bg-primary/10 text-primary ${className}`}>
      <Icon aria-hidden="true" className="h-9 w-9" strokeWidth={1.5} />
      <span aria-hidden="true" className="text-xs font-medium">{label}</span>
    </div>
  )
}

type Flyable = Pick<OpportunityCard, 'title' | 'type' | 'image_thumb_url' | 'image_url'>

// The honest wording under a picture: whose it is, and when it is only the organiser's brand image rather than a flyer for this item.
function creditText(item: Pick<OpportunityCard, 'image_credit' | 'image_via'>): string {
  return item.image_via?.startsWith('organiser homepage') ? `Image: ${item.image_credit} (the organiser's brand image from their homepage)` : `Image: ${item.image_credit}`
}

// A card's picture. The box is always 16:9, so a late or missing picture changes nothing around it.
export function FlyerThumb({ item }: { item: Flyable }) {
  const [lowData] = useTextOnly()
  const [failed, setFailed] = useState(false)
  const show = item.image_thumb_url && !lowData && !failed
  return (
    <div className="aspect-[16/9] w-full overflow-hidden rounded-md border border-line bg-white">
      {show ? (
        <img
          src={item.image_thumb_url!}
          alt={`${item.title} flyer`}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-full w-full object-contain"
        />
      ) : (
        <FlyerPlaceholder kind={item.type} />
      )}
    </div>
  )
}

// The detail page's picture: press it to see it large. Under it: whose image it is, and the link to the official page.
export function FlyerDetail({ item }: { item: Flyable & Pick<OpportunityCard, 'image_credit' | 'source_url' | 'image_via' | 'image_page_url'> }) {
  const [lowData] = useTextOnly()
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const show = item.image_url && !lowData && !failed
  return (
    <figure className="flex flex-col gap-2">
      <div className="aspect-[4/3] w-full overflow-hidden rounded-lg border border-line bg-white">
        {show ? (
          <button type="button" onClick={() => setOpen(true)} aria-label={`Enlarge the flyer of ${item.title}`} className="group relative block h-full w-full">
            <img src={item.image_url!} alt={`${item.title} flyer`} decoding="async" onError={() => setFailed(true)} className="h-full w-full object-contain" />
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-ink/70 px-2 py-1 text-xs font-medium text-background">
              <Maximize2 aria-hidden="true" className="h-3.5 w-3.5" /> Enlarge
            </span>
          </button>
        ) : (
          <FlyerPlaceholder kind={item.type} />
        )}
      </div>
      {show && item.image_credit && (
        <figcaption className="text-xs text-muted">
          {creditText(item)}
          {(item.image_page_url ?? item.source_url) && (
            <>
              {' · '}
              <a href={(item.image_page_url ?? item.source_url)!} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">
                {item.image_via?.startsWith('organiser homepage') ? "Organiser's homepage" : 'Official page'}
              </a>
            </>
          )}
        </figcaption>
      )}
      {item.image_url && lowData && <figcaption className="text-xs text-muted">The flyer is hidden because low-data mode is on.</figcaption>}
      {open && show && <Lightbox src={item.image_url!} alt={`${item.title} flyer`} onClose={() => setOpen(false)} />}
    </figure>
  )
}

function Lightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    close.current?.focus()
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div role="dialog" aria-modal="true" aria-label={alt} className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={onClose}>
      <button ref={close} type="button" onClick={onClose} aria-label="Close the enlarged flyer" className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25">
        <X aria-hidden="true" className="h-6 w-6" />
      </button>
      <img src={src} alt={alt} className="max-h-full max-w-full rounded-md object-contain" onClick={(event) => event.stopPropagation()} />
    </div>
  )
}
