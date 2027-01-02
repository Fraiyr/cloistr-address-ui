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
 * Found on the live walk (card #618): a failed credits request hid the whole
 * dashboard, the linked key showed as truncated hex, and "No Address Found"
 * sent people to the home page instead of the sign-up page.
 */
const PUBKEY = '489601ed5e4a0c1dab46890e53eb63daba95bb21b7fffa9e214bd72f4ed90a46'
const api = vi.hoisted(() => ({
  setSigner: vi.fn(),
  getMyAddress: vi.fn(),
  getCredits: vi.fn(),
  listStorageProducts: vi.fn(),
}))
vi.mock('../lib/api', () => ({ api }))
vi.mock('@cloistr/ui/auth', () => ({ useNostrAuth: () => ({ authState: { pubkey: 'a'.repeat(64) }, signer: {} }) }))
vi.mock('@cloistr/ui/components', () => ({ useSharedSession: () => ({ extensionAsleep: false }), LoginPrompt: () => <div>sign in</div> }))
vi.mock('../components', () => ({
  LightningConfig: () => <div>lightning settings</div>,
  CreditBalance: ({ balance }: { balance: number }) => <div>credit {balance}</div>,
  RelayHints: () => null,
  AddressTransfer: () => null,
  StorageTopups: () => null,
}))

import { render, screen, act, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { nip19 } from 'nostr-tools'
import { Dashboard } from './Dashboard'

const ADDRESS = { username: 'alicewonder', domain: 'example.test', pubkey: PUBKEY, active: true, addresses: [], relays: [] }
const flush = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }) }

describe('Dashboard', () => {
  beforeEach(() => { for (const f of Object.values(api)) f.mockReset() })
  afterEach(cleanup)

  it('still shows the address and settings when the credit balance cannot be loaded', async () => {
    api.getMyAddress.mockResolvedValue(ADDRESS)
    api.getCredits.mockRejectedValue(new Error('Me could not be reached just now.'))
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByText('alicewonder@example.test')).toBeTruthy()
    expect(screen.getByText('lightning settings')).toBeTruthy()
    expect(screen.getByText(/credit balance could not be loaded/i)).toBeTruthy()
  })

  it('shows the linked key as an npub', async () => {
    api.getMyAddress.mockResolvedValue(ADDRESS)
    api.getCredits.mockResolvedValue({ balance_sats: 0 })
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByText(nip19.npubEncode(PUBKEY))).toBeTruthy()
  })

  it('sends someone with no address to the sign-up page', async () => {
    api.getMyAddress.mockResolvedValue(null)
    api.getCredits.mockResolvedValue({ balance_sats: 0 })
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    expect(screen.getByRole('link', { name: /get your address/i }).getAttribute('href')).toBe('/register')
  })

  it('lists every address the person owns, with the main one marked', async () => {
    // Ruling 2026-12-29 (spec R6.6): paying for a second name and not
    // finding it anywhere is a defect.
    api.getMyAddress.mockResolvedValue({
      ...ADDRESS,
      addresses: [
        { username: 'alicewonder', domain: 'example.test', is_primary: true, nip05_active: true, active: true },
        { username: 'alicework', domain: 'example.test', is_primary: false, nip05_active: false, active: true },
      ],
    })
    api.getCredits.mockResolvedValue({ balance_sats: 0 })
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    const list = screen.getByRole('list', { name: /your addresses/i })
    expect(list.textContent).toContain('alicewonder@example.test')
    expect(list.textContent).toContain('alicework@example.test')
    const items = Array.from(list.querySelectorAll('li'))
    const main = items.find((li) => li.textContent?.includes('alicewonder@'))
    const other = items.find((li) => li.textContent?.includes('alicework@'))
    expect(main?.textContent).toMatch(/main/i)
    expect(other?.textContent).not.toMatch(/main/i)
  })
})

