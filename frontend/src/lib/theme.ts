import { useCallback, useState } from 'react'

export type Theme = 'light' | 'dark'

export const THEME_KEY = 'anfanni-theme'

// Decides which theme to start in:
//   1. the choice the person saved last time, otherwise
//   2. whatever their phone/laptop is set to (dark or light).
// index.html runs the same rule BEFORE the page paints, so there is no white flash.
export function resolveTheme(stored: string | null, prefersDark: boolean): Theme {
  if (stored === 'light' || stored === 'dark') return stored
  return prefersDark ? 'dark' : 'light'
}

// Gives components the current theme and a function to flip it.
export function useTheme() {
  // The class on <html> was already set by index.html, so we simply read it.
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
  )

  const toggle = useCallback(() => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.classList.toggle('dark', next === 'dark')
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      // Private browsing can block saving. The theme still changes for this visit.
    }
    setTheme(next)
  }, [theme])

  return { theme, toggle }
}
