// The "frame" around every page.
//   AppLayout    = sidebar (laptop) or bottom bar (phone) + top bar. For the learner's pages.
//   PublicLayout = a simple header and footer. For the landing page, login and portfolios.
// Each page renders inside the <Outlet /> (the empty slot in the middle of the frame).

import { Link, NavLink, Outlet } from 'react-router'
import {
  Briefcase,
  GraduationCap,
  House,
  Moon,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { ButtonLink } from './ui'
import { useAuth } from '../lib/authContext'
import { useTheme } from '../lib/theme'

type NavItem = { to: string; label: string; icon: LucideIcon }

// One list feeds BOTH the sidebar and the phone's bottom bar.
const navItems: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard', icon: House },
  { to: '/tracks', label: 'Learn', icon: GraduationCap },
  { to: '/guide', label: 'Career Guide', icon: Sparkles },
  { to: '/opportunities', label: 'Opportunities', icon: Briefcase },
  { to: '/profile', label: 'Profile', icon: UserRound },
]

// The menu is the same list for everyone, plus "Admin" ONLY for admins.
// (This just hides a link. The server is what really blocks non-admins.)
function useNavItems(): NavItem[] {
  const { profile } = useAuth()
  return profile?.role === 'admin' ? [...navItems, { to: '/admin', label: 'Admin', icon: ShieldCheck }] : navItems
}

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 rounded-lg text-xl font-bold text-brand">
      <img src="/favicon.svg" alt="" className="h-8 w-8" />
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
      className="flex h-11 w-11 items-center justify-center rounded-xl text-ink transition hover:bg-ink/10"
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
  return (
    <div className="min-h-screen lg:pl-64">
      <SkipLink />

      {/* Sidebar: laptops only (hidden below the "lg" breakpoint, 1024px). */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col gap-6 border-r border-line bg-surface p-4 lg:flex">
        <div className="px-2 py-2">
          <Logo />
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1">
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium transition ${
                  isActive ? 'bg-primary text-white' : 'text-muted hover:bg-ink/5 hover:text-ink'
                }`
              }
            >
              <Icon aria-hidden="true" className="h-5 w-5" />
              {label}
            </NavLink>
          ))}
        </nav>
      </aside>

      {/* Top bar */}
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/90 px-4 py-2 backdrop-blur lg:px-8">
        <div className="lg:hidden">
          <Logo />
        </div>
        <form role="search" onSubmit={(e) => e.preventDefault()} className="relative ml-auto hidden max-w-md flex-1 sm:block lg:ml-0">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
          <input
            type="search"
            disabled
            aria-label="Search (coming in a later phase)"
            placeholder="Search (coming soon)"
            className="min-h-11 w-full rounded-xl bg-background pl-10 pr-3 text-base text-ink ring-1 ring-line placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-70"
          />
        </form>
        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <ThemeToggle />
          {session ? (
            <Link
              to="/profile"
              aria-label="Your profile"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-ink transition hover:bg-ink/10"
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

      <main id="main" className="mx-auto w-full max-w-5xl px-4 py-6 pb-28 lg:px-8 lg:pb-10">
        <Outlet />
      </main>

      {/* Bottom bar: phones and tablets only. */}
      <nav
        aria-label="Main"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
        className="fixed inset-x-0 bottom-0 z-30 grid border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {items.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-[11px] font-medium leading-tight transition ${
                isActive ? 'text-brand' : 'text-muted'
              }`
            }
          >
            <Icon aria-hidden="true" className="h-6 w-6" />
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
  return (
    <div className="flex min-h-screen flex-col">
      <SkipLink />
      <header className="border-b border-line bg-surface">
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
        <Outlet />
      </main>

      <footer className="border-t border-line py-6 text-center text-sm text-muted">
        Àǹfààní · Built in Ilorin for young people in Kwara State
      </footer>
    </div>
  )
}
