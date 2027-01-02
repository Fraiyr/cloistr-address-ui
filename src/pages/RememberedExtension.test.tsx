// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://me.cloistr.xyz/dashboard"}
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * A reload by somebody signed in with a browser extension, through the app as it
 * is, the real @cloistr/ui provider and @cloistr/auth signer. Stand-ins: the
 * extension and the network.
 */
vi.hoisted(() => {
  ;(window as unknown as { __CLOISTR_CONFIG__: Record<string, string> }).__CLOISTR_CONFIG__ = {
    relayUrl: 'wss://relay.example.test',
    blossomUrl: 'https://files.example.test',
    discoveryUrl: 'https://discover.example.test',
    signerUrl: 'https://signer.cloistr.xyz',
    environment: 'production',
    nip05Domain: 'example.test',
  }
  window.scrollTo = () => {}
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never
})

import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { beginSignIn, saveSharedSession } from '@cloistr/ui'
import App from '../App'

const KEY = generateSecretKey()
const PK = getPublicKey(KEY)
let asked: string[]
let sent: string[]
let clicked: boolean

const ANSWERS: Record<string, unknown> = {
  '/api/v1/addresses/me': { username: 'alicewonder', domain: 'example.test', pubkey: PK, active: true, addresses: [], relays: [] },
  '/api/v1/credits': { balance_sats: 0 },
  '/api/v1/purchase/quote': { username: 'alicewonder', available: true, price_sats: 1000, tier: 'standard', credits: 0 },
  '/api/v1/products/storage': { products: [] },
}

beforeEach(() => {
  asked = []
  sent = []
  clicked = false
  Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: clicked }) })
  ;(window as unknown as { nostr: object }).nostr = {
    getPublicKey: async () => (asked.push('getPublicKey'), PK),
    signEvent: async (e: never) => (asked.push('signEvent'), finalizeEvent(e, KEY)),
  }
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const { origin, pathname: path } = new URL(String(input), location.href)
    const answer = origin === location.origin ? ANSWERS[path] : undefined
    if (answer) sent.push(path)
    return answer ? new Response(JSON.stringify(answer)) : new Response('{"authenticated":false}')
  }))
  saveSharedSession({ method: 'nip07', pubkey: PK }, { signIn: beginSignIn() })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  for (const c of document.cookie.split(';')) {
    document.cookie = `${c.split('=')[0].trim()}=; domain=.cloistr.xyz; path=/; max-age=0`
  }
  localStorage.clear()
})

const load = (path: string) => {
  history.replaceState({}, '', path)
  render(<App />)
}
const PAGES = [
  { path: '/dashboard', own: 'Show my dashboard', shows: 'alicewonder@example.test' },
  { path: '/purchase/alicewonder', own: 'Show my price', shows: 'Pay Now' },
]

describe.each(PAGES)('$path after a reload', ({ path, own, shows }) => {
  it('waits for a click: the extension is not asked, and nothing of theirs is loaded, shown or called an error', async () => {
    load(path)
    await screen.findByRole('button', { name: own }, { timeout: 8000 })
    expect(screen.queryByText(/please sign in/i)).toBeNull()
    expect(screen.queryByText(shows)).toBeNull()
    expect(document.querySelector('.error-message')).toBeNull()
    expect(screen.queryByText('No Address Found')).toBeNull()
    expect([asked, sent]).toEqual([[], []])
  }, 15000)

  it.each(['the bar', 'the page'])('a click in %s loads it, once', async (where) => {
    load(path)
    const mine = await screen.findByRole('button', { name: own }, { timeout: 8000 })
    clicked = true
    fireEvent.click(where === 'the page' ? mine : screen.getByRole('button', { name: 'Continue with your extension' }))
    await screen.findByText(shows, undefined, { timeout: 8000 })
    clicked = false
    await new Promise((r) => setTimeout(r, 200))
    expect(sent.filter((p) => /me$|quote$/.test(p))).toHaveLength(1)
    await waitFor(() => expect(screen.queryByRole('button', { name: own })).toBeNull())
    expect(screen.queryByRole('button', { name: 'Continue with your extension' })).toBeNull()
  }, 15000)
})
