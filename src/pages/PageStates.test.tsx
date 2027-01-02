// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.hoisted(() => {
  ;(window as unknown as { __CLOISTR_CONFIG__: Record<string, string> }).__CLOISTR_CONFIG__ = {
    relayUrl: 'wss://relay.example.test',
    blossomUrl: 'https://files.example.test',
    discoveryUrl: 'https://discover.example.test',
    signerUrl: 'https://signer.example.test',
    environment: 'test',
    nip05Domain: 'example.test',
  }
})

/**
 * What the dashboard and purchase pages show before there is anything to show
 * (me-core spec R2.5 and R6.1): signed out, loading, no address, and failure.
 */
const PUBKEY = 'a'.repeat(64)
const auth = vi.hoisted(() => ({ value: { authState: { pubkey: null as string | null }, signer: null as object | null } }))
const api = vi.hoisted(() => ({
  setSigner: vi.fn(),
  getMyAddress: vi.fn(),
  getCredits: vi.fn(),
  getPurchaseQuote: vi.fn(),
}))
vi.mock('../lib/api', () => ({ api }))
vi.mock('@cloistr/ui/auth', () => ({ useNostrAuth: () => auth.value }))
vi.mock('@cloistr/ui/components', () => ({
  useSharedSession: () => ({ extensionAsleep: false }),
  LoginPrompt: ({ callToAction }: { callToAction: string }) => <div>{callToAction}</div>,
}))
vi.mock('../components', () => ({
  LightningConfig: () => null,
  CreditBalance: () => null,
  RelayHints: () => null,
  AddressTransfer: () => null,
  StorageTopups: () => null,
}))

import { render, screen, act, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { Dashboard } from './Dashboard'
import { Purchase } from './Purchase'

const ADDRESS = { username: 'alicewonder', domain: 'example.test', pubkey: PUBKEY, active: true, addresses: [], relays: [] }
const signedOut = { authState: { pubkey: null }, signer: null }
const signedIn = { authState: { pubkey: PUBKEY }, signer: {} }
const flush = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }) }

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset()
  api.getCredits.mockResolvedValue({ balance_sats: 0 })
  auth.value = signedIn
})
afterEach(cleanup)

describe('signed out (R2.5)', () => {
  beforeEach(() => { auth.value = signedOut })

  it('the dashboard asks the visitor to sign in, and nothing else', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByText('Please sign in to view your dashboard.')).toBeTruthy()
    expect(screen.queryByText('No Address Found')).toBeNull()
    expect(screen.queryByText('Loading...')).toBeNull()
    expect(api.getMyAddress).not.toHaveBeenCalled()
  })

  it('the purchase page asks the visitor to sign in', async () => {
    render(
      <MemoryRouter initialEntries={['/purchase/alicewonder']}>
        <Routes><Route path="/purchase/:username" element={<Purchase />} /></Routes>
      </MemoryRouter>,
    )
    await flush()
    expect(screen.getByText('Please sign in to continue with your purchase.')).toBeTruthy()
  })
})

describe('the dashboard, signed in (R6.1)', () => {
  it('says it is loading, then shows the address', async () => {
    let answer!: (a: unknown) => void
    api.getMyAddress.mockReturnValue(new Promise((r) => { answer = r }))
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByText('Loading...')).toBeTruthy()
    expect(screen.queryByText('No Address Found')).toBeNull()
    answer(ADDRESS)
    await flush()
    expect(screen.queryByText('Loading...')).toBeNull()
    expect(screen.getByText('alicewonder@example.test')).toBeTruthy()
  })

  it('says so when there is no address', async () => {
    api.getMyAddress.mockResolvedValue(null)
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByText('No Address Found')).toBeTruthy()
  })

  it('shows a failure in words, not as a missing address, and Retry loads it', async () => {
    api.getMyAddress.mockRejectedValueOnce(new Error('Me could not be reached just now.'))
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByText('Me could not be reached just now.')).toBeTruthy()
    expect(screen.queryByText('No Address Found')).toBeNull()
    api.getMyAddress.mockResolvedValue(ADDRESS)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await flush()
    expect(screen.getByText('alicewonder@example.test')).toBeTruthy()
  })
})
