// The Àǹfààní building blocks. Every page is made from these, so the whole site
// looks consistent: one button style, one card style, one badge style, one table
// style, and the same three "what is happening?" screens (loading, empty, error).
//
// Design rules (see AGENT_LOG.md, design notes): calm and clean, left-aligned text,
// 1px borders instead of shadows, emerald only for actions, one type scale
// (12/14/16/20/24/32/40px) and Lucide icons at one size and stroke.

import {
  useId,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { Link, type LinkProps } from 'react-router'
import { BadgeCheck, CircleAlert, CircleCheck, Clock, Info, Inbox, TriangleAlert, type LucideIcon } from 'lucide-react'
import { usePageTitle } from '../lib/pageTitle'

/* ---------- Page heading ---------- */

// The heading at the top of every page. Also sets the browser tab title.
export function PageHeader({
  title,
  subtitle,
  actions,
  eyebrow,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  eyebrow?: ReactNode
}) {
  usePageTitle(title)
  return (
    <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-2 text-sm text-muted">{eyebrow}</div>}
        <h1 className="text-2xl font-semibold sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-base text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </header>
  )
}

// A titled block inside a page ("Your progress", "Upcoming events").
export function Section({
  title,
  action,
  children,
  className = '',
}: {
  title: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`flex flex-col gap-4 ${className}`}>
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-xl font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/* ---------- Buttons ---------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'md' | 'sm'

const base =
  'inline-flex items-center justify-center gap-2 rounded-lg text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60'

const sizes: Record<ButtonSize, string> = {
  md: 'min-h-11 px-4 py-2', // 44px tall: easy to tap with a thumb
  sm: 'min-h-9 px-3 py-1.5',
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-white hover:bg-primary/90',
  secondary: 'bg-surface text-ink ring-1 ring-line hover:bg-ink/5',
  ghost: 'text-ink hover:bg-ink/5',
  danger: 'bg-surface text-red-700 ring-1 ring-red-700/40 hover:bg-red-600/5 dark:text-red-300',
}

function buttonClasses(variant: ButtonVariant, size: ButtonSize, extra = '') {
  return `${base} ${sizes[size]} ${variants[variant]} ${extra}`.trim()
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean // shows a spinner and blocks double-clicks while we wait
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className,
  disabled,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses(variant, size, className)}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  )
}

// Looks like a Button but is really a link (for moving between pages).
export function ButtonLink({
  variant = 'primary',
  size = 'md',
  className,
  ...rest
}: LinkProps & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link className={buttonClasses(variant, size, className)} {...rest} />
}

// A button-looking link that leaves the site (official sources, WhatsApp, YouTube).
export function ExternalLink({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <a target="_blank" rel="noopener noreferrer" className={buttonClasses(variant, size, className)} {...rest}>
      {children}
    </a>
  )
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  )
}

/* ---------- Card ---------- */

export function Card({ children, className = '', 'data-testid': testId }: { children: ReactNode; className?: string; 'data-testid'?: string }) {
  return <div className={`rounded-lg border border-line bg-surface p-5 ${className}`} data-testid={testId}>{children}</div>
}

/* ---------- Badges (small labels) ---------- */

type BadgeVariant = 'verified' | 'watch' | 'closing' | 'neutral' | 'phase' | 'success' | 'warning'

const badgeStyles: Record<BadgeVariant, string> = {
  verified: 'bg-primary text-white', // "Verified" (emerald, white text: 5:1 contrast)
  watch: 'bg-ink/10 text-muted', // "Watch for next round" (grey)
  closing: 'bg-gold text-navy', // "Closing soon" (gold: used only for small accents)
  phase: 'bg-gold/25 text-ink',
  neutral: 'bg-ink/10 text-ink',
  success: 'bg-brand/15 text-brand',
  warning: 'bg-gold/25 text-ink',
}

export function Badge({ variant = 'neutral', children }: { variant?: BadgeVariant; children: ReactNode }) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${badgeStyles[variant]}`}
    >
      {variant === 'verified' && <BadgeCheck aria-hidden="true" className="h-3.5 w-3.5" />}
      {variant === 'closing' && <Clock aria-hidden="true" className="h-3.5 w-3.5" />}
      {children}
    </span>
  )
}

/* ---------- Inline notices ---------- */

type NoticeTone = 'info' | 'success' | 'warning' | 'error'

const noticeStyles: Record<NoticeTone, { box: string; icon: LucideIcon }> = {
  info: { box: 'border-line bg-surface', icon: Info },
  success: { box: 'border-brand/40 bg-brand/5', icon: CircleCheck },
  warning: { box: 'border-gold bg-gold/10', icon: TriangleAlert },
  error: { box: 'border-red-600/40 bg-red-600/5', icon: CircleAlert },
}

export function Notice({ tone = 'info', children, className = '', 'data-testid': testId }: { tone?: NoticeTone; children: ReactNode; className?: string; 'data-testid'?: string }) {
  const { box, icon: Icon } = noticeStyles[tone]
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`flex gap-3 rounded-lg border p-4 text-sm ${box} ${className}`} data-testid={testId}>
      <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/* ---------- Progress and tabs ---------- */

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const percent = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10"
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
    </div>
  )
}

// A row of choices where one is selected (used for filters and tabs).
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-surface p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`min-h-9 shrink-0 rounded-md px-3 text-sm font-medium transition-colors ${
            option.value === value ? 'bg-ink text-background' : 'text-muted hover:text-ink'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/* ---------- Table ---------- */

// Wraps a normal <table>: scrolls sideways on a phone instead of breaking the page.
export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-surface">
      <table className="w-full min-w-[32rem] border-collapse text-left text-sm [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-3 [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-medium [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted">
        {children}
      </table>
    </div>
  )
}

/* ---------- Loading, empty and error screens ---------- */

// Grey pulsing bars shown while data is on its way.
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-md bg-ink/10 ${className}`} />
}

// A grey outline of what is coming, so the page does not jump when the real content arrives.
//   card (default): one card.   list: a stack of rows.   grid: a grid of cards.   page: a title and a few paragraphs.
export function LoadingState({ label = 'Loading…', variant = 'card' }: { label?: string; variant?: 'card' | 'list' | 'grid' | 'page' }) {
  if (variant === 'grid') {
    return (
      <div role="status" aria-busy="true" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <span className="sr-only">{label}</span>
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} className="flex flex-col gap-3">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="mt-2 h-4 w-1/2" />
          </Card>
        ))}
      </div>
    )
  }
  if (variant === 'list') {
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{label}</span>
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i} className="flex flex-col gap-2">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </Card>
        ))}
      </div>
    )
  }
  if (variant === 'page') {
    return (
      <div role="status" aria-busy="true" className="flex max-w-2xl flex-col gap-4">
        <span className="sr-only">{label}</span>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="mt-4 h-24 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </div>
    )
  }
  return (
    <Card>
      <div role="status" aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{label}</span>
        <Skeleton className="h-5 w-1/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    </Card>
  )
}

// The grey outline of a dashboard section (its real title, then two rows), shown while that section's data is on its way.
export function SectionSkeleton({ title }: { title: string }) {
  return (
    <Section title={title}>
      <div role="status" aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">Loading {title.toLowerCase()}…</span>
        <Skeleton className="h-[74px] w-full" />
        <Skeleton className="h-[74px] w-full" />
      </div>
    </Section>
  )
}

// "Nothing here yet": always explain why and offer a next step.
export function EmptyState({
  icon: Icon = Inbox,
  title,
  message,
  action,
}: {
  icon?: LucideIcon
  title: string
  message: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-line p-6 sm:p-8">
      <Icon aria-hidden="true" className="h-5 w-5 text-muted" />
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-muted">{message}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

// "Something went wrong": say what happened and let the person try again.
export function ErrorState({
  title = 'Something went wrong',
  message,
  onRetry,
}: {
  title?: string
  message: string
  onRetry?: () => void
}) {
  return (
    <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border border-red-600/40 bg-red-600/5 p-6 sm:p-8">
      <CircleAlert aria-hidden="true" className="h-5 w-5 text-red-700 dark:text-red-300" />
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="max-w-md text-sm text-muted">{message}</p>
      {onRetry && (
        <Button className="mt-2" variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  )
}

/* ---------- Form fields ---------- */

const controlClasses =
  'min-h-11 w-full rounded-lg bg-surface px-3 text-base text-ink ring-1 ring-ink/60 placeholder:text-muted aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-red-600 disabled:opacity-60'

function FieldMessages({ id, hint, error }: { id: string; hint?: string; error?: string }) {
  return (
    <>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
    </>
  )
}

function describedBy(id: string, hint?: string, error?: string) {
  const ids = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')
  return ids || undefined
}

type FieldExtras = { label: string; hint?: string; error?: string }

export function TextField({ label, hint, error, className = '', ...input }: FieldExtras & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} className={controlClasses} {...input} />
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  )
}

export function TextAreaField({ label, hint, error, className = '', ...input }: FieldExtras & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId()
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        className={`${controlClasses} min-h-28 py-2 leading-6`}
        {...input}
      />
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  )
}

export function SelectField({ label, hint, error, className = '', children, ...select }: FieldExtras & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId()
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} className={controlClasses} {...select}>
        {children}
      </select>
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  )
}

export function CheckboxField({
  label,
  hint,
  error,
  ...input
}: { label: ReactNode; hint?: string; error?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, hint, error)}
          className="mt-1 h-5 w-5 shrink-0 accent-primary"
          {...input}
        />
        <label htmlFor={id} className={`text-base ${input.disabled ? 'text-muted' : ''}`}>
          {label}
        </label>
      </div>
      <div className="pl-8">
        <FieldMessages id={id} hint={hint} error={error} />
      </div>
    </div>
  )
}

/* ---------- Confirm dialog ---------- */

// A question the person must answer before something that is hard to undo (for example changing track).
export function ConfirmDialog({
  title, children, confirmLabel, cancelLabel = 'Cancel', onConfirm, onCancel, busy = false,
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  cancelLabel?: string
  onConfirm: () => void
  onCancel: () => void
  busy?: boolean
}) {
  const id = useId()
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        className="flex w-full max-w-md flex-col gap-4 rounded-lg border border-line bg-surface p-6"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.key === 'Escape' && onCancel()}
      >
        <h2 id={`${id}-title`} className="text-lg font-semibold">{title}</h2>
        <div id={`${id}-body`} className="flex flex-col gap-2 text-base text-muted">{children}</div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>
          <Button onClick={onConfirm} loading={busy} autoFocus>{confirmLabel}</Button>
        </div>
      </div>
    </div>
  )
}
