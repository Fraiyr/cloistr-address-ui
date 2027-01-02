// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'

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
 * cloistr-pr on !126: after a transfer the dashboard reloads, the transfer box
 * goes away with the address, and the person read "No Address Found" right
 * after an irreversible action. The dashboard itself must say what happened.
 * Through the real AddressTransfer.
 */
const api = vi.hoisted(() => ({
  setSigner: vi.fn(),
  getMyAddress: vi.fn(),
  getCredits: vi.fn(),
  transferAddress: vi.fn(),
  listStorageProducts: vi.fn().mockResolvedValue([]),
}))
vi.mock('../lib/api', () => ({ api }))
vi.mock('@cloistr/ui/auth', () => ({ useNostrAuth: () => ({ authState: { pubkey: 'a'.repeat(64) }, signer: {} }) }))
vi.mock('@cloistr/ui/components', () => ({ useSharedSession: () => ({ extensionAsleep: false }), LoginPrompt: () => <div>sign in</div> }))
vi.mock('../components', async (orig) => ({
  ...(await orig<typeof import('../components')>()),
  LightningConfig: () => null,
  CreditBalance: () => null,
  RelayHints: () => null,
  StorageTopups: () => null,
}))

import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { nip19, generateSecretKey, getPublicKey } from 'nostr-tools'
import { Dashboard } from './Dashboard'

const ME = getPublicKey(generateSecretKey())
const TARGET = getPublicKey(generateSecretKey())
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }) }

describe('Dashboard transfer', () => {
  afterEach(cleanup)

  it('says the address now belongs to the new key, even when it was the only address', async () => {
    api.getMyAddress
      .mockResolvedValueOnce({ username: 'alicewonder', domain: 'example.test', pubkey: ME, active: true })
      .mockResolvedValue(null)
    api.getCredits.mockResolvedValue({ balance_sats: 0 })
    api.transferAddress.mockResolvedValue({})
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    fireEvent.change(screen.getByLabelText(/new owner/i), { target: { value: nip19.npubEncode(TARGET) } })
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))
    fireEvent.change(screen.getByLabelText(/type alicewonder to confirm/i), { target: { value: 'alicewonder' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^transfer/i })) })
    await flush()
    const done = screen.getByRole('status')
    expect(done.textContent).toContain('alicewonder@example.test now belongs to')
    expect(done.textContent).toContain(nip19.npubEncode(TARGET))
  })

  it('drops that message when the next transfer is refused: it would read as if that one had worked', async () => {
    const own = (username: string) => ({ username, domain: 'example.test', pubkey: ME, active: true })
    api.getMyAddress.mockReset().mockResolvedValueOnce(own('alicewonder')).mockResolvedValue(own('secondname'))
    api.getCredits.mockResolvedValue({ balance_sats: 0 })
    api.transferAddress.mockReset().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('You can transfer this address again after 2027-01-06.'))
    const transfer = async (name: string) => {
      fireEvent.change(screen.getByLabelText(/new owner/i), { target: { value: nip19.npubEncode(TARGET) } })
      fireEvent.click(screen.getByRole('button', { name: /continue/i }))
      fireEvent.change(screen.getByLabelText(new RegExp(`type ${name} to confirm`, 'i')), { target: { value: name } })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^transfer/i })) })
      await flush()
    }
    render(<MemoryRouter><Dashboard /></MemoryRouter>)
    await flush()
    await transfer('alicewonder')
    expect(screen.getByText(/now belongs to/)).toBeTruthy()
    await transfer('secondname')
    expect(screen.getByText(/again after 2027-01-06/)).toBeTruthy()
    expect(screen.queryByText(/now belongs to/)).toBeNull()
  })
})
