// One chat box used for both the lesson tutor and the Career Guide.
// It loads your saved messages, sends new ones, and shows loading and error states.
// AI answers are shown as Markdown and say which lessons they were based on.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { SendHorizontal } from 'lucide-react'
import { Markdown } from './Markdown'
import { Button, Notice, Skeleton } from './ui'
import { ApiError, getChat, type ChatMessage, type ChatReply } from '../lib/api'

type Shown = ChatMessage & { sources?: ChatReply['sources'] }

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
  send: (message: string) => Promise<ChatReply>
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
    setMessages((current) => [...current, { role: 'user', content: clean }])
    setText('')
    try {
      const answer = await send(clean)
      setMessages((current) => [...current, { role: 'assistant', content: answer.reply, sources: answer.sources }])
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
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
              {message.sources && message.sources.length > 0 && (
                <p className="text-xs text-muted">Based on: {message.sources.map((s) => s.title).join(', ')}</p>
              )}
            </div>
          ),
        )}
        {busy && (
          <div role="status" className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted">{label} is thinking…</span>
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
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
