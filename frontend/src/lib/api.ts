// All calls from the website to our backend live in this one file.
// (Later phases add more functions here, e.g. getTracks(), getOpportunities().)

// Where the backend lives. In development it is the FastAPI server on your laptop.
// To point at a different server later, set VITE_API_URL in frontend/.env.local.
const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:8000').replace(/\/$/, '')

// Give up after 8 seconds so the page never "loads" forever on a weak connection.
const TIMEOUT_MS = 8000

export type HealthResponse = { status: string }

// A small error type so the screen can show a friendly message.
export class ApiError extends Error {}

async function request<T>(path: string): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    const response = await fetch(`${API_URL}${path}`, { signal: controller.signal })
    if (!response.ok) {
      throw new ApiError(`The server answered with an error (code ${response.status}).`)
    }
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The server took too long to answer.')
    }
    throw new ApiError('Could not reach the server. Is the backend running?')
  } finally {
    clearTimeout(timer)
  }
}

// Asks the backend "are you awake?" (GET /api/health).
export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health')
}
