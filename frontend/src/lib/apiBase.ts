// WHERE the website sends its requests (Phase 21).
//
// On the live site the website (anfanni.vercel.app) and the backend (anfanni-api.onrender.com) are different "sites". A request from one to the
// other is a cross-site request: phones, mobile networks, private-DNS settings, content blockers and Safari's tracking protection are all allowed
// to make those fail, even when a laptop is fine. So in production the website asks ITS OWN address ("/api/..."), and Vercel forwards that to the
// backend (the rewrite in frontend/vercel.json). The phone then only ever talks to one site, and no cookie or CORS permission is involved.
//
// Safety net: if the forwarding is not there (or fails: Vercel's HTML 404/502/504 page instead of our JSON), the website quietly uses the
// backend's own address (VITE_API_URL) for the rest of the visit, exactly as before. So it works with or without the rewrite.

// VITE_API_MODE: 'direct' (never forward) or 'same-site' (always forward, even on localhost: used by the browser tests). Normally unset.
export type ApiEnv = { VITE_API_URL?: string; VITE_API_MODE?: string; PROD?: boolean }

// Same-site only for a built website running on a real address. On your own computer (npm run dev, or opening a build on localhost) the
// backend is called directly, as before.
export function sameSiteApi(env: ApiEnv, hostname: string): boolean {
  if (!env.PROD) return false
  if (env.VITE_API_MODE === 'direct') return false // an escape hatch for a host that has no forwarding rule
  if (env.VITE_API_MODE === 'same-site') return true
  return !['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname)
}

// Our backend only ever answers JSON (or an image/calendar file). An HTML page, or a gateway error from the host, means the
// request never reached the backend: the forwarding rule is missing or broken.
export function looksLikeProxyFailure(response: Pick<Response, 'ok' | 'status' | 'headers'>): boolean {
  const type = response.headers.get('content-type') ?? ''
  if (type.includes('text/html')) return true
  return [502, 503, 504].includes(response.status) && !type.includes('json')
}

let usingSameSite = false
let direct = '' // the backend's own address, the fallback ('' when it is not configured)

export function configureApiBase(sameSite: boolean, directUrl: string): void {
  usingSameSite = sameSite
  direct = directUrl
}

// The start of every API address: '' (this site) or the backend's own address.
export const apiBase = (): string => (usingSameSite ? '' : direct)
export const isSameSite = (): boolean => usingSameSite

// A drop-in for fetch(): `path` starts with /api. Only requests that cannot have changed anything on the server are repeated on the
// fallback: a GET, or any request whose answer was an HTML page (it never reached the backend).
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!usingSameSite) return fetch(`${direct}${path}`, init)
  const canFallBack = direct !== ''
  const method = (init.method ?? 'GET').toUpperCase()
  let response: Response
  try {
    response = await fetch(path, init)
  } catch (error) {
    if (!canFallBack || method !== 'GET' || (error instanceof DOMException && error.name === 'AbortError')) throw error
    usingSameSite = false // this website cannot reach itself: use the backend's address from now on
    return fetch(`${direct}${path}`, init)
  }
  if (canFallBack && looksLikeProxyFailure(response)) {
    usingSameSite = false // the forwarding rule does not work: remember it for this visit
    return fetch(`${direct}${path}`, init)
  }
  return response
}
