// "Text-only / low-data mode": hides videos so the page loads fast on small data bundles.
// The choice is remembered on this device.

import { useState } from 'react'

const KEY = 'anfanni-text-only'

export function useTextOnly(): [boolean, (value: boolean) => void] {
  const [textOnly, setTextOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem(KEY) === '1'
    } catch {
      return false
    }
  })
  function set(value: boolean) {
    setTextOnly(value)
    try {
      localStorage.setItem(KEY, value ? '1' : '0')
    } catch {
      // Private mode: the choice just lasts until the page is closed.
    }
  }
  return [textOnly, set]
}
