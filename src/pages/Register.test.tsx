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
 * Found on the live walk (card #618): a newcomer chose a name, pressed Get,
 * created an account in the sign-in box, and then had to find and press Get
 * again; and the page greeted them "Welcome back!".
 */
const auth = vi.hoisted(() => ({ pubkey: null as string | null }))
vi.mock('@cloistr/ui/auth', () => ({ useNostrAuth: () => ({ authState: { pubkey: auth.pubkey }, signer: {} }) }))
vi.mock('@cloistr/ui/components', () => ({
  LoginModal: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div>sign-in box</div> : null),
}))
vi.mock('../components', () => ({
  UsernameInput: ({ onSelect }: { onSelect: (u: string, a: boolean, p?: number) => void }) => (
    <button onClick={() => onSelect('alicewonder', true, 0)}>pick alicewonder</button>
  ),
}))
vi.mock('../lib/api', () => ({ api: { getPricingTiers: vi.fn().mockReturnValue(new Promise(() => {})) } }))

import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { Register } from './Register'

const page = () => (
  <MemoryRouter initialEntries={['/register']}>
    <Routes>
      <Route path="/register" element={<Register />} />
      <Route path="/purchase/:username" element={<div>purchase page</div>} />
    </Routes>
  </MemoryRouter>
)

describe('Register', () => {
  beforeEach(() => { auth.pubkey = null })
  afterEach(cleanup)

  it('goes on to the chosen name once the newcomer has signed in', async () => {
    const { rerender } = render(page())
    fireEvent.click(screen.getByText('pick alicewonder'))
    fireEvent.click(screen.getByRole('button', { name: /^Get alicewonder/ }))
    expect(screen.getByText('sign-in box')).toBeTruthy()
    auth.pubkey = 'a'.repeat(64)
    await act(async () => { rerender(page()) })
    expect(screen.getByText('purchase page')).toBeTruthy()
  })

  it('does not move on by itself when nobody pressed Get', async () => {
    const { rerender } = render(page())
    fireEvent.click(screen.getByText('pick alicewonder'))
    auth.pubkey = 'a'.repeat(64)
    await act(async () => { rerender(page()) })
    expect(screen.queryByText('purchase page')).toBeNull()
  })

  it('does not greet a signed-in visitor as returning', () => {
    auth.pubkey = 'a'.repeat(64)
    render(page())
    expect(screen.queryByText(/welcome back/i)).toBeNull()
    expect(screen.getByRole('link', { name: /dashboard/i })).toBeTruthy()
  })

  it('says what the address does for a person, not the protocol names', () => {
    render(page())
    expect(screen.getByText(/a verified name people can find you by/i)).toBeTruthy()
    expect(screen.getByText(/receive bitcoin payments at your address/i)).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'NIP-05 Verification' })).toBeNull()
  })
})

