// "Text-only / low-data mode": hides videos and flyer images so pages load fast on small data bundles.
// The choice is remembered on this device, and every part of the page that uses it changes together.

import { useSyncExternalStore } from 'react'

const KEY = 'anfanni-text-only'
const listeners = new Set<() => void>()
let memory = false // used when the browser blocks storage

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return memory
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function write(value: boolean) {
  memory = value
  try {
    localStorage.setItem(KEY, value ? '1' : '0')
  } catch {
    // Private mode: the choice just lasts until the page is closed.
  }
  listeners.forEach((listener) => listener())
}

export function useTextOnly(): [boolean, (value: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), write]
}
