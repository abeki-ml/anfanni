// Phase 21: phones must never make cross-site requests. The website asks its own address; Vercel forwards; the old way is the safety net.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import vercelJson from '../../vercel.json?raw'
import { apiBase, apiFetch, configureApiBase, looksLikeProxyFailure, sameSiteApi } from './apiBase'

const DIRECT = 'https://anfanni-api.onrender.com'
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const html = (status = 200) => new Response('<!doctype html><html></html>', { status, headers: { 'content-type': 'text/html' } })

describe('which address is used', () => {
  it('a built website on a real address asks its own address, whatever VITE_API_URL is', () => {
    expect(sameSiteApi({ PROD: true, VITE_API_URL: DIRECT }, 'anfanni.vercel.app')).toBe(true)
    expect(sameSiteApi({ PROD: true }, 'anfanni.vercel.app')).toBe(true) // and a missing VITE_API_URL no longer matters
    expect(sameSiteApi({ PROD: true, VITE_API_URL: DIRECT }, 'www.anfanni.org')).toBe(true)
  })
  it('your own computer keeps calling the backend directly', () => {
    expect(sameSiteApi({ PROD: false }, 'localhost')).toBe(false)
    expect(sameSiteApi({ PROD: true }, 'localhost')).toBe(false)
    expect(sameSiteApi({ PROD: true }, '127.0.0.1')).toBe(false)
  })
  it('can be forced either way', () => {
    expect(sameSiteApi({ PROD: true, VITE_API_MODE: 'direct' }, 'anfanni.vercel.app')).toBe(false)
    expect(sameSiteApi({ PROD: true, VITE_API_MODE: 'same-site' }, 'localhost')).toBe(true)
  })
})

describe('what counts as "the forwarding is not working"', () => {
  const h = (type: string) => new Headers({ 'content-type': type })
  it('an HTML page, or a gateway error that is not JSON', () => {
    expect(looksLikeProxyFailure({ ok: true, status: 200, headers: h('text/html; charset=utf-8') })).toBe(true)
    expect(looksLikeProxyFailure({ ok: false, status: 404, headers: h('text/html') })).toBe(true)
    expect(looksLikeProxyFailure({ ok: false, status: 504, headers: h('text/plain') })).toBe(true)
  })
  it('never our own answers, even our own errors', () => {
    expect(looksLikeProxyFailure({ ok: true, status: 200, headers: h('application/json') })).toBe(false)
    expect(looksLikeProxyFailure({ ok: false, status: 404, headers: h('application/json') })).toBe(false)
    expect(looksLikeProxyFailure({ ok: false, status: 503, headers: h('application/json') })).toBe(false) // "the demo is busy" is a real answer
    expect(looksLikeProxyFailure({ ok: true, status: 200, headers: h('image/svg+xml') })).toBe(false)
  })
})

describe('apiFetch', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())
  const urls = () => fetchMock.mock.calls.map((c) => String(c[0]))

  it('same-site: a relative address, one request, no other site involved', async () => {
    configureApiBase(true, DIRECT)
    fetchMock.mockResolvedValue(json({ ok: 1 }))
    await apiFetch('/api/demo/start', { method: 'POST', body: '{}' })
    expect(urls()).toEqual(['/api/demo/start'])
    expect(apiBase()).toBe('')
  })

  it('without the forwarding rule (an HTML page comes back) the backend address is used, and remembered', async () => {
    configureApiBase(true, DIRECT)
    fetchMock.mockResolvedValueOnce(html()).mockResolvedValue(json({ ok: 1 }))
    const response = await apiFetch('/api/demo/start', { method: 'POST', body: '{}' }) // even a POST: the HTML proves it never reached the backend
    expect(await response.json()).toEqual({ ok: 1 })
    expect(urls()).toEqual(['/api/demo/start', `${DIRECT}/api/demo/start`])
    await apiFetch('/api/tracks')
    expect(urls().at(-1)).toBe(`${DIRECT}/api/tracks`) // the next call goes straight there
    expect(apiBase()).toBe(DIRECT)
  })

  it('a network failure on a GET falls back; on a POST it is NOT repeated (it might have been saved)', async () => {
    configureApiBase(true, DIRECT)
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(json([]))
    await apiFetch('/api/tracks')
    expect(urls()).toEqual(['/api/tracks', `${DIRECT}/api/tracks`])

    configureApiBase(true, DIRECT)
    fetchMock.mockReset()
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(apiFetch('/api/me', { method: 'PUT', body: '{}' })).rejects.toThrow('Failed to fetch')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a timeout (abort) is never repeated on the other address', async () => {
    configureApiBase(true, DIRECT)
    fetchMock.mockRejectedValue(new DOMException('aborted', 'AbortError'))
    await expect(apiFetch('/api/tracks')).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('our own error answers (404, 409, 503 as JSON) are answers, not a reason to switch', async () => {
    configureApiBase(true, DIRECT)
    fetchMock.mockResolvedValue(json({ detail: 'Profile not found.' }, 404))
    const response = await apiFetch('/api/me')
    expect(response.status).toBe(404)
    expect(apiBase()).toBe('')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('with no backend address configured there is nothing to fall back to', async () => {
    configureApiBase(true, '')
    fetchMock.mockResolvedValue(html())
    expect((await apiFetch('/api/tracks')).headers.get('content-type')).toContain('html')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('direct mode (your own computer) uses the backend address as before', async () => {
    configureApiBase(false, 'http://localhost:8000')
    fetchMock.mockResolvedValue(json({}))
    await apiFetch('/api/health')
    expect(urls()).toEqual(['http://localhost:8000/api/health'])
  })
})

describe('frontend/vercel.json', () => {
  const config = JSON.parse(vercelJson) as { rewrites: { source: string; destination: string }[] }
  it('forwards /api/* to the backend BEFORE the catch-all that serves the app', () => {
    const [api, ...rest] = config.rewrites
    expect(api).toEqual({ source: '/api/:path*', destination: 'https://anfanni-api.onrender.com/api/:path*' })
    expect(rest).toEqual([{ source: '/(.*)', destination: '/index.html' }]) // every other address still opens the React app
  })
})
