// The "frame" around every page.
//   AppLayout    = sidebar (laptop) or bottom bar (phone) + top bar. For the learner's pages.
//   PublicLayout = a simple header and footer. For the landing page, login and portfolios.
// Each page renders inside the <Outlet /> (the empty slot in the middle of the frame).

import { Suspense, useSyncExternalStore } from 'react'
import { Link, NavLink, Outlet } from 'react-router'
import {
  Briefcase,
  GraduationCap,
  Hammer,
  House,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { DemoBanner } from './DemoBanner'
import { ButtonLink, LoadingState } from './ui'
import { useAuth } from '../lib/authContext'
import { getDemoRestarts, onDemoChange } from '../lib/demo'
import { useTheme } from '../lib/theme'

type NavItem = { to: string; label: string; icon: LucideIcon }

// One list feeds BOTH the sidebar and the phone's bottom bar.
const navItems: NavItem[] = [
  { to: '/tracks', label: 'Learn', icon: GraduationCap },
  { to: '/build', label: 'Build Portfolio', icon: Hammer },
  { to: '/opportunities', label: 'Opportunities', icon: Briefcase },
  { to: '/guide', label: 'AI Guide', icon: Sparkles },
]

// The menu is the same list for everyone, plus "Admin" ONLY for admins.
// (This just hides a link. The server is what really blocks non-admins.)
function useNavItems(): NavItem[] {
  const { profile } = useAuth()
  return profile?.role === 'admin' ? [...navItems, { to: '/admin', label: 'Admin', icon: ShieldCheck }] : navItems
}

function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="flex items-center gap-2 rounded-lg text-xl font-semibold text-ink">
      <img src="/favicon.svg" alt="" className="h-7 w-7" />
      Àǹfààní
    </Link>
  )
}

function ThemeToggle() {
  const { theme, toggle } = useTheme()
  const goingDark = theme === 'light'
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={goingDark ? 'Switch to dark mode' : 'Switch to light mode'}
      className="flex h-11 w-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-ink/5 hover:text-ink"
    >
      {goingDark ? <Moon aria-hidden="true" className="h-5 w-5" /> : <Sun aria-hidden="true" className="h-5 w-5" />}
    </button>
  )
}

// Lets keyboard users jump past the menu. Hidden until you press Tab.
function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only rounded-lg bg-primary px-4 py-2 font-semibold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50"
    >
      Skip to main content
    </a>
  )
}

/* ---------- Learner pages ---------- */

export function AppLayout() {
  const items = useNavItems()
  const { session } = useAuth()
  const pageKey = useSyncExternalStore(onDemoChange, getDemoRestarts)
  return (
    <div className="min-h-screen lg:pl-60 print:pl-0">
      <SkipLink />
      <div className="lg:pl-0"><DemoBanner /></div>

      {/* Sidebar: laptops only (hidden below the "lg" breakpoint, 1024px). */}
      <aside className="fixed inset-y-0 left-0 hidden w-60 print:!hidden flex-col gap-6 border-r border-line bg-surface p-4 lg:flex">
        <div className="px-2 py-2">
          <Logo to={session ? '/dashboard' : '/'} />
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  isActive ? 'bg-ink/[0.07] text-ink' : 'text-muted hover:bg-ink/5 hover:text-ink'
                }`
              }
            >
              <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-30 print:hidden flex items-center gap-3 border-b border-line bg-surface px-4 py-2 lg:justify-end lg:px-8">
        <div className="lg:hidden">
          <Logo to={session ? '/dashboard' : '/'} />
        </div>
        <div className="ml-auto flex items-center gap-1 lg:ml-0">
          <ThemeToggle />
          {session && (
            <Link
              to="/dashboard"
              aria-label="Your dashboard"
              className="flex h-11 w-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-ink/5 hover:text-ink"
            >
              <House aria-hidden="true" className="h-5 w-5" />
            </Link>
          )}
          {session ? (
            <Link
              to="/profile"
              aria-label="Your profile"
              className="flex h-11 w-11 items-center justify-center rounded-lg text-muted transition-colors hover:bg-ink/5 hover:text-ink"
            >
              <UserRound aria-hidden="true" className="h-5 w-5" />
            </Link>
          ) : (
            <ButtonLink to="/auth" variant="secondary" size="sm">
              Log in
            </ButtonLink>
          )}
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-5xl px-4 py-8 pb-28 lg:px-8 lg:pb-12">
        {/* The frame stays on screen while a page's code downloads; a grey skeleton shows in the slot meanwhile. */}
        {/* key: Restart demo gives a NEW demo copy, so the page is rebuilt and never left showing the old copy's numbers. (Real accounts must NOT
            change the key: the sign-up page would be rebuilt in the middle of saving the profile.) */}
        <Suspense key={pageKey} fallback={<LoadingState label="Loading the page…" variant="list" />}>
          <Outlet />
        </Suspense>
      </main>

      {/* Bottom bar: phones and tablets only. */}
      <nav
        aria-label="Main"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
        className="fixed inset-x-0 bottom-0 z-30 grid print:hidden border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {items.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium leading-tight transition ${
                isActive ? 'text-ink' : 'text-muted'
              }`
            }
          >
            <Icon aria-hidden="true" className="h-5 w-5" />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

/* ---------- Public pages ---------- */

export function PublicLayout() {
  const { session } = useAuth()
  const pageKey = useSyncExternalStore(onDemoChange, getDemoRestarts)
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <DemoBanner />
      <header className="border-b border-line bg-surface print:hidden">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-4 py-2 sm:px-6">
          <Logo />
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            {session ? (
              <ButtonLink to="/dashboard" variant="secondary" size="sm">
                Dashboard
              </ButtonLink>
            ) : (
              <ButtonLink to="/auth" variant="secondary" size="sm">
                Log in
              </ButtonLink>
            )}
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        {/* The frame stays on screen while a page's code downloads; a grey skeleton shows in the slot meanwhile. */}
        <Suspense key={pageKey} fallback={<LoadingState label="Loading the page…" />}>
          <Outlet />
        </Suspense>
      </main>

      <footer className="border-t border-line py-6 text-sm text-muted print:hidden">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 sm:flex-row sm:justify-between sm:px-6">
          <span>Àǹfààní. Built in Ilorin for young people in Kwara State.</span>
          <Link to="/privacy" className="underline underline-offset-2 hover:text-ink">
            Privacy notice
          </Link>
        </div>
      </footer>
    </div>
  )
}
