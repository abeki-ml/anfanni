// A learner's project screenshot: an image, at most 2 MB, saved in their own folder of the Supabase Storage bucket "project-screenshots".
// The backend only accepts a path that starts with the learner's own id, and the bucket's rules (README) enforce the same thing.

import { supabase } from './supabase'

export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024
export const SCREENSHOT_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }

// Returns a sentence for the learner when the file is not allowed, or null when it is fine.
export function screenshotProblem(file: { type: string; size: number }): string | null {
  if (!SCREENSHOT_TYPES[file.type]) return 'Please choose an image: PNG, JPG, WEBP or GIF.'
  if (file.size > MAX_SCREENSHOT_BYTES) return 'The image is bigger than 2 MB. Please choose a smaller one.'
  return null
}

export async function uploadScreenshot(userId: string, file: File): Promise<string> {
  const problem = screenshotProblem(file)
  if (problem) throw new Error(problem)
  if (!supabase) throw new Error('Uploads are not set up yet.')
  const path = `${userId}/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.${SCREENSHOT_TYPES[file.type]}`
  const { error } = await supabase.storage.from('project-screenshots').upload(path, file, { contentType: file.type, upsert: false })
  if (error) throw new Error('The upload did not work. Please try again.')
  return path
}
