// @vitest-environment jsdom
import React from 'react'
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
const auth = vi.hoisted(() => ({ pubkey: null as string | null, bump: () => {} }))
vi.mock('@cloistr/ui/auth', () => ({ useNostrAuth: () => { const [, r] = React.useState(0); auth.bump = () => r((n: number) => n + 1); return { authState: { pubkey: auth.pubkey }, signer: {} } } }))
vi.mock('@cloistr/ui/components', () => ({
  LoginModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) => (isOpen ? <button onClick={() => { auth.pubkey = 'a'.repeat(64); auth.bump(); onClose() }}>sign in works</button> : null),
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

describe('Register with a box that closes itself on success', () => {
  beforeEach(() => { auth.pubkey = null })
  afterEach(cleanup)

  it('goes on to the chosen name when the real box closes itself on success', async () => {
    render(page())
    fireEvent.click(screen.getByText('pick alicewonder'))
    fireEvent.click(screen.getByRole('button', { name: /^Get alicewonder/ }))
    await act(async () => { fireEvent.click(screen.getByText('sign in works')) })
    expect(screen.getByText('purchase page')).toBeTruthy()
  })
})
