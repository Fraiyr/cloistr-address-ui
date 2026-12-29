// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { CreditBalance } from './CreditBalance'

/**
 * The server refuses every withdrawal (there is no payout behind it yet), but
 * the card said "You can withdraw credits to any Lightning Address" and offered
 * a form that always failed (card #618).
 */
describe('CreditBalance', () => {
  afterEach(cleanup)

  it('says withdrawals are not available yet, and that credits can be spent', () => {
    render(<CreditBalance balance={500} onWithdraw={vi.fn()} />)
    expect(screen.getByText(/withdrawals are not available yet/i)).toBeTruthy()
    expect(screen.getByText(/spend/i)).toBeTruthy()
    expect(screen.queryByText(/you can withdraw credits/i)).toBeNull()
  })

  it('does not offer a withdrawal the server will refuse', () => {
    render(<CreditBalance balance={500} onWithdraw={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /withdraw/i })).toBeNull()
  })

  it('shows the balance', () => {
    render(<CreditBalance balance={1500} onWithdraw={vi.fn()} />)
    expect(screen.getByText('1,500')).toBeTruthy()
  })
})
