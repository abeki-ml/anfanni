import { useEffect } from 'react'

// Puts the page name in the browser tab, e.g. "Learn · Àǹfààní".
// With no title it shows just "Àǹfààní" (used by the landing page).
export function usePageTitle(title?: string) {
  useEffect(() => {
    document.title = title ? `${title} · Àǹfààní` : 'Àǹfààní'
  }, [title])
}
