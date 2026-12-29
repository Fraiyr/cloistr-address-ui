import { describe, it, expect } from 'vitest'
import { plainError } from './errors'

/** Errors reach people in words, never "API error: 403" (card #618). */
describe('plainError', () => {
  it('uses the server message when there is one', () => {
    expect(plainError(409, { error: 'This address is no longer yours' })).toBe('This address is no longer yours')
  })

  it('says what a status means when the server sent no message', () => {
    expect(plainError(401, null)).toMatch(/sign in again/i)
    expect(plainError(403, null)).toMatch(/refused/i)
    expect(plainError(429, null)).toMatch(/too many/i)
    expect(plainError(503, null)).toMatch(/try again/i)
    expect(plainError(502, '<html>bad gateway</html>')).toMatch(/could not be reached/i)
  })

  it('never shows a bare status code', () => {
    for (const s of [400, 401, 403, 404, 409, 418, 429, 500, 502, 503]) {
      expect(plainError(s, null)).not.toMatch(/API error|^\d+$/)
    }
  })
})
