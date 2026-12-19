import { describe, expect, it } from 'vitest'
import { resolveApiUrl } from './api'

describe('the server address of the website', () => {
  it('comes from VITE_API_URL, without a trailing slash', () => {
    expect(resolveApiUrl({ VITE_API_URL: 'https://anfanni-api.onrender.com/', PROD: true })).toEqual({ url: 'https://anfanni-api.onrender.com', missing: false })
    expect(resolveApiUrl({ VITE_API_URL: ' https://x.example/// ' }).url).toBe('https://x.example')
  })

  it('falls back to the laptop server only while developing', () => {
    expect(resolveApiUrl({ PROD: false })).toEqual({ url: 'http://localhost:8000', missing: false })
    expect(resolveApiUrl({ VITE_API_URL: '' }).missing).toBe(false)
  })

  it('refuses to guess in a production build', () => {
    expect(resolveApiUrl({ PROD: true }).missing).toBe(true)
    expect(resolveApiUrl({ VITE_API_URL: '   ', PROD: true }).missing).toBe(true)
  })
})
