import { describe, it, expect, vi, afterEach } from 'vitest'
import { AddressAPI } from './api'
import { plainError } from './errors'

/** Spec R6.5: neither the browser's nor the server's raw text reaches a person. */
describe('what a failed call says', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('says Me could not be reached when the connection drops, not "Failed to fetch"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const api = new AddressAPI()
    await expect(api.getPricingTiers()).rejects.toThrow(/could not be reached.*connection/i)
    await expect(api.checkAvailability('alice')).rejects.toThrow(/could not be reached.*connection/i)
  })

  it('does not repeat a bare "Service error" from a server fault', () => {
    expect(plainError(500, { error: 'Service error' })).toMatch(/try again/i)
  })

  it('still uses the server words for a refusal or a known outage', () => {
    expect(plainError(409, { error: 'This address is no longer yours' })).toBe('This address is no longer yours')
    expect(plainError(503, { error: 'Lightning is temporarily unavailable' })).toBe('Lightning is temporarily unavailable')
  })
})
