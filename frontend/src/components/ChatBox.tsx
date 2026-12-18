// One chat box used for both the lesson tutor and the Career Guide.
// It loads your saved messages, sends new ones, and shows loading and error states.
// AI answers are shown as Markdown. While the AI works, the box shows what it is doing ("Searching verified
// opportunities…"), and each answer keeps a short line saying which of our data it checked.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Check, Loader2, SendHorizontal } from 'lucide-react'
import { Markdown } from './Markdown'
import { Button, Notice, Skeleton } from './ui'
import { ApiError, getChat, type ChatEvent, type ChatMessage, type ChatReply, type ToolUse } from '../lib/api'

type Shown = ChatMessage & { sources?: ChatReply['sources']; tools?: ToolUse[] }
type Working = { name: string; label: string; state: 'running' | 'done'; count?: number | null }

// "3 found" / "none found" for the searches. The lessons list has no count worth showing.
function countText(name: string, count: number | null | undefined): string {
  if (name === 'get_lessons' || count === null || count === undefined) return ''
  return count === 0 ? ' · none found' : ` · ${count} found`
}

export function ChatBox({
  context,
  send,
  label,
  placeholder,
  suggestions = [],
  intro,
  footer,
  tall = false,
}: {
  context: string // "guide" or "tutor:<lesson id>": which saved conversation to load
  send: (message: string, onEvent: (event: ChatEvent) => void) => Promise<ChatReply>
  label: string // names the AI in the chat, e.g. "Career Guide"
  placeholder: string
  suggestions?: string[]
  intro?: ReactNode
  footer?: ReactNode
  tall?: boolean
}) {
  const [messages, setMessages] = useState<Shown[]>([])
  const [loaded, setLoaded] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [working, setWorking] = useState<Working[]>([]) // what the AI is doing right now
  const [error, setError] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  // Load the saved conversation once (and again if the context changes, e.g. a different lesson).
  useEffect(() => {
    let cancelled = false
    getChat(context)
      .then((saved) => {
        if (!cancelled) {
          setMessages(Array.isArray(saved) ? saved : [])
          setLoaded(true)
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded(true) // no saved messages is fine; the box still works
      })
    return () => {
      cancelled = true
    }
  }, [context])

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [messages, busy])

  async function ask(question: string) {
    const clean = question.trim()
    if (clean.length < 2 || busy) return
    setError(null)
    setBusy(true)
    setWorking([])
    setMessages((current) => [...current, { role: 'user', content: clean }])
    setText('')
    try {
      const answer = await send(clean, (event) => {
        if (event.type !== 'tool') return
        const step: Working = { name: event.name, label: event.label, state: event.state, count: event.count }
        // A "done" event replaces the "running" line of the same tool; a new tool adds a line.
        setWorking((current) => {
          const index = current.findLastIndex((w) => w.name === event.name && w.state === 'running')
          return event.state === 'done' && index !== -1 ? current.map((w, i) => (i === index ? step : w)) : [...current, step]
        })
      })
      setMessages((current) => [...current, { role: 'assistant', content: answer.reply, sources: answer.sources, tools: answer.tools }])
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
      setWorking([])
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    void ask(text)
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        role="log"
        aria-live="polite"
        aria-label={`${label} conversation`}
        className={`flex flex-col gap-4 overflow-y-auto rounded-lg border border-line bg-surface p-4 ${tall ? 'min-h-72 max-h-[28rem]' : 'min-h-40 max-h-96'}`}
      >
        {!loaded && <Skeleton className="h-4 w-2/3" />}
        {loaded && messages.length === 0 && !busy && (
          <div className="flex flex-col gap-3 text-sm text-muted">
            {intro}
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void ask(suggestion)}
                    className="min-h-9 rounded-lg border border-line px-3 py-1.5 text-left text-sm text-ink transition-colors hover:bg-ink/5"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((message, index) =>
          message.role === 'user' ? (
            <div key={index} className="ml-auto max-w-[90%] rounded-lg bg-ink/[0.06] px-3 py-2 text-base">
              {message.content}
            </div>
          ) : (
            <div key={index} className="flex max-w-[95%] flex-col gap-2">
              <span className="text-xs font-medium text-muted">{label}</span>
              <Markdown>{message.content}</Markdown>
              {message.tools && message.tools.length > 0 && (
                <ul className="flex flex-col gap-1 text-xs text-muted" aria-label="What the AI checked">
                  {message.tools.map((tool, index) => (
                    <li key={index} className="flex items-center gap-1.5">
                      <Check aria-hidden="true" className="h-4 w-4 text-brand" />
                      {tool.label}
                      {countText(tool.name, tool.count)}
                    </li>
                  ))}
                </ul>
              )}
              {message.sources && message.sources.length > 0 && (
                <p className="text-xs text-muted">Based on: {message.sources.map((s) => s.title).join(', ')}</p>
              )}
            </div>
          ),
        )}
        {busy && (
          <div role="status" className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted">{label} is thinking…</span>
            {working.length === 0 ? (
              <>
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </>
            ) : (
              <ul className="flex flex-col gap-1 text-sm text-muted">
                {working.map((step, index) => (
                  <li key={index} className="flex items-center gap-2">
                    {step.state === 'running' ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Check aria-hidden="true" className="h-4 w-4 text-brand" />}
                    {step.label}
                    {step.state === 'done' && countText(step.name, step.count)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      <form onSubmit={onSubmit} className="flex items-end gap-2">
        <label className="sr-only" htmlFor={`chat-${context}`}>
          Your message to the {label}
        </label>
        <textarea
          id={`chat-${context}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter makes a new line (on a phone, use the Send button).
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void ask(text)
            }
          }}
          rows={2}
          maxLength={1000}
          placeholder={placeholder}
          className="min-h-11 flex-1 resize-none rounded-lg bg-surface px-3 py-2 text-base text-ink ring-1 ring-ink/60 placeholder:text-muted"
        />
        <Button type="submit" loading={busy} disabled={text.trim().length < 2} aria-label="Send message">
          <SendHorizontal aria-hidden="true" className="h-4 w-4" />
          <span className="hidden sm:inline">Send</span>
        </Button>
      </form>
      {footer}
    </div>
  )
}
