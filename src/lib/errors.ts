/**
 * What a failed request says to a person. The server's own message when it
 * sent one; otherwise what the status means, in words. Never "API error: 403"
 * (card #618: that is what the Lightning save showed).
 */
export function plainError(status: number, body: unknown): string {
  if (body && typeof body === 'object') {
    const b = body as { error?: unknown; message?: unknown }
    if (typeof b.error === 'string' && b.error.trim()) return b.error
    if (typeof b.message === 'string' && b.message.trim()) return b.message
  }
  if (status === 401) return 'Your sign-in has expired. Please sign in again.'
  if (status === 403) return 'That was refused. If it keeps happening, sign out and sign in again.'
  if (status === 404) return 'That could not be found.'
  if (status === 429) return 'Too many requests. Please wait a minute and try again.'
  if (status === 503) return 'This is not available right now. Please try again in a few minutes.'
  if (status >= 500) return 'Me could not be reached just now. Please try again in a minute.'
  return 'That did not work. Please try again.'
}
