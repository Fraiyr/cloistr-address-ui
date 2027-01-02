// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// config.ts fails closed without a runtime config; supply one before imports.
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
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

/**
 * The purchase page, end to end against a mocked API. Found on the live site
 * (card #618): a free claim registered the name but the page then polled the
 * status of an invoice that does not exist, forever; a paid invoice without a
 * Lightning payment request blanked the page; an expired invoice left only
 * "Back to Home".
 */
const api = vi.hoisted(() => ({
  setSigner: vi.fn(),
  getPurchaseQuote: vi.fn(),
  createPurchaseInvoice: vi.fn(),
  getPaymentStatus: vi.fn(),
}))
vi.mock('../lib/api', () => ({ api }))
vi.mock('@cloistr/ui/auth', () => ({
  useNostrAuth: () => ({ authState: { pubkey: 'a'.repeat(64) }, signer: {} }),
}))
vi.mock('@cloistr/ui/components', () => ({ useSharedSession: () => ({ extensionAsleep: false }), LoginPrompt: () => <div>sign in</div> }))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,') } }))

import { Purchase } from './Purchase'

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

const mount = async (name = 'alicewonder') => {
  render(
    <MemoryRouter initialEntries={[`/purchase/${name}`]}>
      <Routes>
        <Route path="/purchase/:username" element={<Purchase />} />
        <Route path="/success/:username" element={<div>success page for {name}</div>} />
      </Routes>
    </MemoryRouter>,
  )
  await flush()
}

const freeQuote = { username: 'alicewonder', available: true, price_sats: 0, tier: 'standard', credits: 0 }
const paidQuote = { username: 'alicewonder', available: true, price_sats: 1000, tier: 'standard', credits: 0 }
const invoice = {
  invoice_id: 'INV1',
  username: 'alicewonder',
  amount_sats: 1000,
  payment_request: 'lnbc10u1ptest',
  expires_at: new Date(Date.now() + 3600_000).toISOString(),
}

describe('Purchase', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    for (const f of Object.values(api)) f.mockReset()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('takes a free claim straight to the success page, without polling an invoice', async () => {
    api.getPurchaseQuote.mockResolvedValue(freeQuote)
    // What the server answers when no payment is needed: no invoice_id.
    api.createPurchaseInvoice.mockResolvedValue({
      success: true, username: 'alicewonder', credits_used: 0,
      message: 'Address registered successfully', payment_method: 'credits',
    })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Claim Free' }))
    await flush()
    expect(screen.getByText('success page for alicewonder')).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(10_000) })
    expect(api.getPaymentStatus).not.toHaveBeenCalled()
  })

  it('takes a claim paid in full from credits straight to the success page', async () => {
    api.getPurchaseQuote.mockResolvedValue({ ...paidQuote, credits: 5000 })
    api.createPurchaseInvoice.mockResolvedValue({
      success: true, username: 'alicewonder', credits_used: 1000,
      message: 'Address registered successfully', payment_method: 'credits',
    })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Claim Free' }))
    await flush()
    expect(screen.getByText('success page for alicewonder')).toBeTruthy()
    expect(api.getPaymentStatus).not.toHaveBeenCalled()
  })

  it('says Lightning is unavailable, rather than going blank, when the invoice has no payment request', async () => {
    api.getPurchaseQuote.mockResolvedValue(paidQuote)
    api.createPurchaseInvoice.mockResolvedValue({ ...invoice, payment_request: undefined })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    expect(screen.getByText(/Lightning payments are not available right now/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
    expect(api.getPaymentStatus).not.toHaveBeenCalled()
  })

  it('does not offer a new invoice off the page clock alone, only once the server says expired', async () => {
    // cloistr-pr on !125: a fast local clock must not mint a second payable
    // invoice for one purchase.
    api.getPurchaseQuote.mockResolvedValue(paidQuote)
    api.createPurchaseInvoice
      .mockResolvedValueOnce({ ...invoice, expires_at: new Date(Date.now() + 2000).toISOString() })
      .mockResolvedValueOnce({ ...invoice, invoice_id: 'INV2' })
    api.getPaymentStatus.mockResolvedValue({ status: 'pending' })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    await act(async () => { vi.advanceTimersByTime(4000) })
    await flush()
    expect(screen.queryByRole('button', { name: 'Get a new invoice' })).toBeNull()
    expect(screen.getByText(/checking whether it was paid/i)).toBeTruthy()
    api.getPaymentStatus.mockResolvedValue({ status: 'expired' })
    await act(async () => { vi.advanceTimersByTime(3500) })
    await flush()
    expect(screen.getByText(/expired before it was paid/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Get a new invoice' }))
    await flush()
    expect(api.createPurchaseInvoice).toHaveBeenCalledTimes(2)
  })

  it('ignores a check of the old invoice that answers after the new one was made', async () => {
    api.getPurchaseQuote.mockResolvedValue(paidQuote)
    api.createPurchaseInvoice
      .mockResolvedValueOnce(invoice)
      .mockResolvedValueOnce({ ...invoice, invoice_id: 'INV2' })
    let late: (v: unknown) => void = () => {}
    api.getPaymentStatus
      .mockReturnValueOnce(new Promise((r) => { late = r })) // INV1, first check: slow
      .mockResolvedValueOnce({ status: 'expired' }) // INV1, second check
      .mockResolvedValue({ status: 'pending' }) // INV2
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    await act(async () => { vi.advanceTimersByTime(3100) }) // check 1 starts, hangs
    await act(async () => { vi.advanceTimersByTime(3000) }) // check 2: expired
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Get a new invoice' }))
    await flush()
    await act(async () => { late({ status: 'expired' }) }) // the stale check 1 lands
    await flush()
    expect(screen.queryByText(/expired before it was paid/)).toBeNull()
    await act(async () => { vi.advanceTimersByTime(3100) })
    await flush()
    expect(api.getPaymentStatus).toHaveBeenLastCalledWith('INV2')
  })

  it('offers a new invoice when the status check reports it expired', async () => {
    api.getPurchaseQuote.mockResolvedValue(paidQuote)
    api.createPurchaseInvoice.mockResolvedValue(invoice)
    api.getPaymentStatus.mockResolvedValue({ status: 'expired' })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    await act(async () => { vi.advanceTimersByTime(3500) })
    await flush()
    expect(screen.getByText(/expired before it was paid/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Get a new invoice' })).toBeTruthy()
  })

  it('says the name went to someone else, and that the payment became credit, when it lost the race', async () => {
    api.getPurchaseQuote.mockResolvedValue(paidQuote)
    api.createPurchaseInvoice.mockResolvedValue(invoice)
    api.getPaymentStatus.mockResolvedValue({ status: 'failed', reason: 'name_taken' })
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    await act(async () => { vi.advanceTimersByTime(3500) })
    await flush()
    expect(screen.getByText(/claimed by someone else.*added to your credit/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Get a new invoice' })).toBeNull()
  })

  it('shows the tier and the payment status in words, not raw ids', async () => {
    api.getPurchaseQuote.mockResolvedValue({ ...paidQuote, tier: 'ultra_premium' })
    api.createPurchaseInvoice.mockResolvedValue(invoice)
    api.getPaymentStatus.mockResolvedValue({ status: 'pending' })
    await mount()
    expect(screen.getByText('Ultra Premium')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    await act(async () => { vi.advanceTimersByTime(3500) })
    await flush()
    expect(screen.getByText('Waiting for payment…')).toBeTruthy()
    expect(screen.queryByText(/Status: pending/)).toBeNull()
  })

  it('says the invoice is being made, and ignores a second press, while it is created', async () => {
    api.getPurchaseQuote.mockResolvedValue(paidQuote)
    let answer: (v: unknown) => void = () => {}
    api.createPurchaseInvoice.mockReturnValue(new Promise((r) => { answer = r }))
    await mount()
    fireEvent.click(screen.getByRole('button', { name: 'Pay Now' }))
    await flush()
    const busy = screen.getByRole('button', { name: /Creating your invoice/ }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    fireEvent.click(busy)
    expect(api.createPurchaseInvoice).toHaveBeenCalledTimes(1)
    answer(invoice)
    await flush()
  })
})
