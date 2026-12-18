// The Àǹfààní building blocks. Every page is made from these, so the whole site
// looks consistent (think of them as Lego bricks: Button, Card, Badge, and the
// three "what is happening?" screens: Loading, Empty, Error).

import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Link, type LinkProps } from 'react-router'
import { BadgeCheck, CircleAlert, Clock, Inbox, type LucideIcon } from 'lucide-react'
import { usePageTitle } from '../lib/pageTitle'

/* ---------- Page heading ---------- */

// The big heading at the top of every page. Also sets the browser tab title.
export function PageHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  usePageTitle(title)
  return (
    <header className="mb-6">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-2 text-lg text-muted">{subtitle}</p>}
    </header>
  )
}

/* ---------- Buttons ---------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost'
type ButtonSize = 'md' | 'sm'

const base =
  'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition disabled:cursor-not-allowed disabled:opacity-60'

const sizes: Record<ButtonSize, string> = {
  md: 'min-h-11 px-4 py-2 text-base', // 44px tall: easy to tap with a thumb
  sm: 'min-h-9 px-3 py-1.5 text-sm',
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-white hover:bg-primary/90',
  secondary: 'bg-surface text-ink ring-1 ring-line hover:bg-ink/5',
  ghost: 'text-ink hover:bg-ink/10',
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

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  )
}

/* ---------- Card ---------- */

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-line sm:p-6 ${className}`}>
      {children}
    </div>
  )
}

/* ---------- Badges (small labels) ---------- */

type BadgeVariant = 'verified' | 'watch' | 'closing' | 'neutral' | 'phase'

const badgeStyles: Record<BadgeVariant, string> = {
  verified: 'bg-primary text-white', // "Verified ✓" (emerald)
  watch: 'bg-ink/10 text-muted', // "Watch for next round" (grey)
  closing: 'bg-gold text-navy', // "Closing soon" (gold)
  phase: 'bg-gold/25 text-ink', // "Coming in Phase X"
  neutral: 'bg-ink/10 text-ink',
}

export function Badge({
  variant = 'neutral',
  children,
}: {
  variant?: BadgeVariant
  children: ReactNode
}) {
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-full px-3 py-1 text-sm font-semibold ${badgeStyles[variant]}`}
    >
      {variant === 'verified' && <BadgeCheck aria-hidden="true" className="h-4 w-4" />}
      {variant === 'closing' && <Clock aria-hidden="true" className="h-4 w-4" />}
      {children}
    </span>
  )
}

/* ---------- Loading, empty and error screens ---------- */

// Grey pulsing bars shown while data is on its way.
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-lg bg-ink/10 ${className}`} />
}

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  return (
    <Card>
      <div role="status" aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{label}</span>
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
    </Card>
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
    <Card className="flex flex-col items-center gap-3 py-10 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand/10 text-brand">
        <Icon aria-hidden="true" className="h-6 w-6" />
      </span>
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="max-w-md text-muted">{message}</p>
      {action}
    </Card>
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
    <Card className="flex flex-col items-center gap-3 py-10 text-center">
      <div role="alert" className="flex flex-col items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-600/10 text-red-700 dark:text-red-300">
          <CircleAlert aria-hidden="true" className="h-6 w-6" />
        </span>
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="max-w-md text-muted">{message}</p>
      </div>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </Card>
  )
}

/* ---------- Form fields ---------- */

const controlClasses =
  'min-h-11 w-full rounded-xl bg-background px-3 text-base text-ink ring-1 ring-ink/60 placeholder:text-muted aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-red-600 disabled:opacity-60'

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
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} className={controlClasses} {...input} />
      <FieldMessages id={id} hint={hint} error={error} />
    </div>
  )
}

export function SelectField({ label, hint, error, className = '', children, ...select }: FieldExtras & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId()
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="font-medium">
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
        <label htmlFor={id} className={input.disabled ? 'text-muted' : ''}>
          {label}
        </label>
      </div>
      <div className="pl-8">
        <FieldMessages id={id} hint={hint} error={error} />
      </div>
    </div>
  )
}
