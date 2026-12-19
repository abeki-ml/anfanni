// The rules for an admin-uploaded flyer (the server checks them again).

export const MAX_FLYER_BYTES = 5 * 1024 * 1024
export const FLYER_TYPES = ['image/jpeg', 'image/png', 'image/webp']

// A sentence for the admin when the file is not allowed, or null when it is fine.
export function flyerProblem(file: { type: string; size: number }): string | null {
  if (!FLYER_TYPES.includes(file.type)) return 'Please choose a jpg, png or webp image.'
  if (file.size > MAX_FLYER_BYTES) return 'The image is bigger than 5 MB. Please choose a smaller one.'
  if (file.size === 0) return 'That file is empty.'
  return null
}
