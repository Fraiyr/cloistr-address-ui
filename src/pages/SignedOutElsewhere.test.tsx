// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://me.cloistr.xyz/dashboard"}
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.hoisted(() => {
  ;(window as unknown as { __CLOISTR_CONFIG__: Record<string, string> }).__CLOISTR_CONFIG__ = {
    relayUrl: 'wss://relay.example.test',
    blossomUrl: 'https://files.example.test',
    discoveryUrl: 'https://discover.example.test',
    signerUrl: 'https://signer.example.test',
    environment: 'production',
    nip05Domain: 'example.test',
  }
})

/**
 * A page left open while the person signs out in another Cloistr app, and then
 * while someone else signs in on it. Through the real @cloistr/ui provider: the
 * only stand-ins are the browser extension, the network and Me's own API.
 * Nothing of the first person may stay on the page, least of all an invoice:
 * paying it would buy the name for them.
 */
const api = vi.hoisted(() => ({
  setSigner: vi.fn(),
  getMyAddress: vi.fn(),
  getCredits: vi.fn(),
  getPurchaseQuote: vi.fn(),
  createPurchaseInvoice: vi.fn(),
  getPaymentStatus: vi.fn(),
  checkAvailability: vi.fn(),
  getPricingTiers: vi.fn(),
}))
vi.mock('../lib/api', () => ({ api }))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,') } }))
vi.mock('../components', async (orig) => ({
  ...(await orig<typeof import('../components')>()),
  LightningConfig: () => null,
  CreditBalance: () => null,
  RelayHints: () => null,
  AddressTransfer: () => null,
  StorageTopups: () => null,
}))

import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { beginSignIn, claimConnection } from '@cloistr/ui'
import { useNostrAuth } from '@cloistr/ui/auth'
import { SharedAuthProvider } from '@cloistr/ui/components'
import { Dashboard } from './Dashboard'
import { Purchase } from './Purchase'
import { Register } from './Register'

const ALICE = 'a'.repeat(64)
const BOB = 'b'.repeat(64)

let auth: ReturnType<typeof useNostrAuth>
function Probe() {
  auth = useNostrAuth()
  return <div data-testid="who">{auth.authState.pubkey ?? 'nobody'}</div>
}

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const who = () => screen.getByTestId('who').textContent

async function signIn(pubkey: string) {
  ;(window as unknown as { nostr: object }).nostr = {
    getPublicKey: async () => pubkey,
    signEvent: async (e: object) => ({ ...e, pubkey, id: '0'.repeat(64), sig: '0'.repeat(128) }),
  }
  await act(async () => {
    const attempt = beginSignIn()
    claimConnection(attempt, { method: 'nip07' })
    const connecting = auth.connectNip07()
    await vi.advanceTimersByTimeAsync(3000)
    await connecting
    attempt.done()
  })
  await pass(100)
  expect(who()).toBe(pubkey)
}

/** What another Cloistr app does to the shared cookies when the person signs out. */
async function signOutInAnotherApp() {
  await pass(50)
  document.cookie = `cloistr_signed_out_at=${Date.now()}; domain=.cloistr.xyz; path=/; max-age=9999; secure`
  for (const name of ['method', 'pubkey', 'bunker', 'active_pubkey']) {
    document.cookie = `cloistr_auth_${name}=; domain=.cloistr.xyz; path=/; max-age=0`
  }
  await pass(6000) // no focus, no reload: an open page looks every five seconds
  await pass(500) // the page redraws when the wait above ends; let it settle
  expect(who()).toBe('nobody')
}

async function open(path: string) {
  render(
    <SharedAuthProvider signerUrl="https://signer.example.test">
      <Probe />
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/register" element={<Register />} />
          <Route path="/purchase/:username" element={<Purchase />} />
          <Route path="/success/:username" element={<div>success page</div>} />
        </Routes>
      </MemoryRouter>
    </SharedAuthProvider>,
  )
  await pass(5000)
}

const address = (username: string, pubkey: string) =>
  ({ username, domain: 'example.test', pubkey, active: true, addresses: [], relays: [] })
const quote = { username: 'alicewonder', available: true, price_sats: 1000, tier: 'standard', credits: 0 }
const invoice = () => ({
  invoice_id: 'INV1', username: 'alicewonder', amount_sats: 1000, payment_request: 'lnbc10u1palice',
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
})

// The library remembers the latest time it has seen, so each test starts later
// than the one before: a sign-out dated in the past would not count.
let clock = Date.now()

beforeEach(() => {
  clock += 3600_000
  vi.useFakeTimers({ now: clock })
  for (const f of Object.values(api)) f.mockReset()
  api.getCredits.mockResolvedValue({ balance_sats: 0 })
  api.getPurchaseQuote.mockResolvedValue(quote)
  api.getPaymentStatus.mockResolvedValue({ status: 'pending' })
  api.getPricingTiers.mockRejectedValue(new Error('not in this test'))
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const c of document.cookie.split(';')) {
    document.cookie = `${c.split('=')[0].trim()}=; domain=.cloistr.xyz; path=/; max-age=0`
  }
  localStorage.clear()
})

describe('the dashboard, open while the person signs out in another app', () => {
  it('asks to sign in, and shows nothing of the address', async () => {
    api.getMyAddress.mockResolvedValue(address('alicewonder', ALICE))
    await open('/dashboard')
    await signIn(ALICE)
    expect(screen.getByText('alicewonder@example.test')).toBeTruthy()
    await signOutInAnotherApp()
    expect(screen.getByText('Please sign in to view your dashboard.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('alicewonder')
  })

  it('never shows the first person\'s address to the next one, even while loading or from a late answer', async () => {
    let late!: (a: unknown) => void
    api.getMyAddress.mockResolvedValueOnce(address('alicewonder', ALICE))
    await open('/dashboard')
    await signIn(ALICE)
    await signOutInAnotherApp()
    api.getMyAddress.mockReturnValue(new Promise((r) => { late = r }))
    const seen: string[] = []
    const watcher = new MutationObserver(() => {
      if (document.body.textContent!.includes(BOB)) seen.push(document.body.textContent!)
    })
    watcher.observe(document.body, { childList: true, subtree: true, characterData: true })
    await signIn(BOB)
    watcher.disconnect()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((t) => t.includes('alicewonder'))).toEqual([])
    await act(async () => { late(address('bobbuilder', BOB)) })
    expect(screen.getByText('bobbuilder@example.test')).toBeTruthy()
  })

  it('ignores the first person\'s address when it arrives after the next one\'s', async () => {
    let late!: (a: unknown) => void
    api.getMyAddress.mockReturnValueOnce(new Promise((r) => { late = r }))
    await open('/dashboard')
    await signIn(ALICE)
    await signOutInAnotherApp()
    api.getMyAddress.mockResolvedValue(address('bobbuilder', BOB))
    await signIn(BOB)
    await act(async () => { late(address('alicewonder', ALICE)) })
    expect(screen.getByText('bobbuilder@example.test')).toBeTruthy()
    expect(document.body.textContent).not.toContain('alicewonder')
  })
})

describe('the purchase page, open while the person signs out in another app', () => {
  const pay = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await pass(100)
  }
  const invoiceShown = () => document.body.innerHTML.includes('lnbc10u1palice')

  it('takes the invoice off the page, and the next person does not see it', async () => {
    api.createPurchaseInvoice.mockResolvedValue(invoice())
    await open('/purchase/alicewonder')
    await signIn(ALICE)
    await pay()
    expect(invoiceShown()).toBe(true)
    await signOutInAnotherApp()
    expect(invoiceShown()).toBe(false)
    expect(screen.getByText('Please sign in to continue with your purchase.')).toBeTruthy()
    await signIn(BOB)
    expect(invoiceShown()).toBe(false)
    expect(screen.getByRole('button', { name: 'Pay Now' })).toBeTruthy()
  })

  it('does not show an invoice that is only made after the sign-out', async () => {
    let late!: (v: unknown) => void
    api.createPurchaseInvoice.mockReturnValue(new Promise((r) => { late = r }))
    await open('/purchase/alicewonder')
    await signIn(ALICE)
    await pay()
    await signOutInAnotherApp()
    await signIn(BOB)
    await act(async () => { late(invoice()) })
    await pass(7000)
    expect(invoiceShown()).toBe(false)
    expect(api.getPaymentStatus).not.toHaveBeenCalled()
  })

  it('does not take the next person to the success page of the first one\'s purchase', async () => {
    let late!: (v: unknown) => void
    api.createPurchaseInvoice.mockResolvedValue(invoice())
    api.getPaymentStatus.mockReturnValueOnce(new Promise((r) => { late = r }))
    await open('/purchase/alicewonder')
    await signIn(ALICE)
    await pay()
    await pass(3100)
    await signOutInAnotherApp()
    await signIn(BOB)
    await act(async () => { late({ status: 'completed' }) })
    await pass(100)
    expect(screen.queryByText('success page')).toBeNull()
  })
})

describe('the sign-up page, open while the person changes', () => {
  it('checks the typed name again: its price depends on who is asking', async () => {
    api.checkAvailability.mockResolvedValue({ username: 'alicewonder', available: true, price_sats: 1000 })
    await open('/register')
    await signIn(ALICE)
    fireEvent.change(screen.getByPlaceholderText('username'), { target: { value: 'alicewonder' } })
    await pass(500)
    expect(screen.getByRole('button', { name: /Get alicewonder@example.test/ }).textContent).toContain('1,000')
    api.checkAvailability.mockResolvedValue({ username: 'alicewonder', available: true, price_sats: 0 })
    await signOutInAnotherApp()
    expect(api.setSigner).toHaveBeenLastCalledWith(null)
    expect(screen.getByRole('button', { name: /Get alicewonder@example.test/ }).textContent).not.toContain('1,000')
  })
})
