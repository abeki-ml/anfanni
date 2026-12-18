// A YouTube video shown inside the page. We use the "nocookie" address (YouTube's privacy mode)
// and always credit the creator under the video (AGENT_BRIEF.md Section 7.4). We never download
// or re-host other people's videos; this is YouTube's own player.

import { ExternalLink as ExternalIcon } from 'lucide-react'

export function VideoEmbed({
  youtubeId,
  title,
  creator,
  url,
  minutes,
}: {
  youtubeId: string
  title: string | null
  creator: string | null
  url: string | null
  minutes: number | null
}) {
  const label = title ?? 'Lesson video'
  return (
    <figure className="flex flex-col gap-3">
      <div className="aspect-video w-full overflow-hidden rounded-lg border border-line bg-ink/5">
        <iframe
          className="h-full w-full"
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(youtubeId)}`}
          title={label}
          loading="lazy"
          allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        <span>
          {label}
          {creator ? `, by ${creator}` : ''}
        </span>
        {minutes ? <span aria-hidden="true">·</span> : null}
        {minutes ? <span>Watch about {minutes} minutes</span> : null}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-ink">
            Open on YouTube <ExternalIcon aria-hidden="true" className="h-3.5 w-3.5" />
          </a>
        )}
      </figcaption>
    </figure>
  )
}
